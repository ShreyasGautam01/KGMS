"""Unit tests for text utilities, graph command parsers, staging approvals, and trusted-source validators."""
import json
import unittest
from unittest.mock import patch

from app.utils.text_utils import (
    strip_html,
    strip_markdown,
    to_plain_text,
    word_count,
    char_count,
    strip_llm_code_fences,
    is_stub_or_directive,
    extract_html_headings,
    is_heading_only_outline,
)
from app.services import graph_service
from app.services.predicate_registry import (
    ALLOWED_PREDICATES,
    CANONICAL_PREDICATE_ORDER,
    PREDICATE_SPECS,
    normalize_edge_semantics,
)
from app.services.graph_service import (
    _parse_connect_command,
    _parse_node_command,
    _slugify_id,
    _parse_citations,
)
from app.services.trusted_knowledge_service import (
    classify_domain_trust,
    _is_public_http_url,
    _reconstruct_openalex_abstract,
    _build_search_query,
)
from app.utils.file_validation import validate_uploaded_image, safe_delete_upload
from app.services import optimization_service
import tempfile, os


class TestTextUtils(unittest.TestCase):
    def test_strip_html_and_entities(self):
        self.assertEqual(strip_html("<p>Hello <strong>world</strong> &amp; friends</p>"), "Hello world & friends")
        self.assertEqual(strip_html(""), "")

    def test_strip_markdown_and_counts(self):
        md = "## Heading\n\nSome **bold** and [link](https://example.com) text"
        self.assertEqual(strip_markdown(md), "Heading\n\nSome bold and link text")
        self.assertEqual(word_count("<p>One two <em>three</em></p>"), 3)
        self.assertEqual(char_count("<p>Hi!</p>"), 3)

    def test_strip_llm_code_fences(self):
        fenced = "```json\n{\"ok\": true}\n```"
        self.assertEqual(strip_llm_code_fences(fenced), '{"ok": true}')
        self.assertEqual(strip_llm_code_fences('{"ok": true}'), '{"ok": true}')


class TestGraphParsingHelpers(unittest.TestCase):
    def test_parse_connect_commands(self):
        self.assertEqual(
            _parse_connect_command("Backpropagation -> enables -> Gradient Descent"),
            ("Backpropagation", "ENABLES", "Gradient Descent"),
        )
        self.assertEqual(
            _parse_connect_command("/link topic:ML -[ANALOGOUS_TO]-> topic:Biology"),
            ("topic:ML", "ANALOGOUS_TO", "topic:Biology"),
        )
        self.assertIsNone(_parse_connect_command("just random text"))

    def test_parse_node_commands(self):
        self.assertEqual(
            _parse_node_command("/node Neural Networks | Example | CNN | Image grid filters"),
            ("Neural Networks", "Example", "CNN", "Image grid filters"),
        )
        self.assertIsNone(_parse_node_command("/node incomplete | two"))

    def test_slugify_and_parse_citations(self):
        self.assertEqual(_slugify_id("Vanishing Gradient Problem!"), "vanishing_gradient_problem")
        self.assertEqual(_parse_citations('[{"id": "S1"}]'), [{"id": "S1"}])
        self.assertEqual(_parse_citations("not-json"), [])
        self.assertEqual(_parse_citations(None), [])


class TestTrustedKnowledgeHelpers(unittest.TestCase):
    def test_domain_trust_tiers(self):
        self.assertEqual(classify_domain_trust("https://arxiv.org/abs/1706.03762"), "PEER_REVIEWED")
        self.assertEqual(classify_domain_trust("https://www.nature.com/articles/s41586"), "PEER_REVIEWED")
        self.assertEqual(classify_domain_trust("https://cs231n.stanford.edu/notes/"), "INSTITUTIONAL")
        self.assertEqual(classify_domain_trust("https://www.nih.gov/health"), "INSTITUTIONAL")
        self.assertEqual(classify_domain_trust("https://docs.python.org/3/"), "INSTITUTIONAL")
        self.assertEqual(classify_domain_trust("https://en.wikipedia.org/wiki/SVM"), "REFERENCE")
        self.assertEqual(classify_domain_trust("https://my-random-blog.biz/post"), "UNVERIFIED")

    def test_ssrf_url_guard(self):
        self.assertFalse(_is_public_http_url("http://127.0.0.1:8000/api/health"))
        self.assertFalse(_is_public_http_url("http://localhost:7474"))
        self.assertFalse(_is_public_http_url("http://169.254.169.254/latest/meta-data"))
        self.assertFalse(_is_public_http_url("http://10.0.0.1/internal"))
        self.assertFalse(_is_public_http_url("file:///C:/Windows/win.ini"))
        self.assertTrue(_is_public_http_url("https://en.wikipedia.org/wiki/Backpropagation"))

    def test_openalex_abstract_reconstruction(self):
        inv = {"Neural": [0], "networks": [1], "learn.": [2]}
        self.assertEqual(_reconstruct_openalex_abstract(inv), "Neural networks learn.")
        self.assertEqual(_reconstruct_openalex_abstract(None), "")

    def test_build_search_query(self):
        self.assertEqual(_build_search_query("Untitled Note (2)", "Kernel Trick"), "Kernel Trick")
        self.assertEqual(_build_search_query("Support Vector Machines", "Kernel Trick"), "Support Vector Machines Kernel Trick")
        self.assertEqual(_build_search_query("Backpropagation", "Backpropagation Algorithm"), "Backpropagation Algorithm")

    def test_stub_and_outline_detection(self):
        self.assertTrue(is_stub_or_directive("Generate the definition"))
        self.assertTrue(is_stub_or_directive("Explain this concept"))
        self.assertTrue(is_stub_or_directive(""))
        self.assertTrue(is_stub_or_directive("Short"))
        self.assertFalse(is_stub_or_directive("A gradient vector points in the direction of steepest ascent of a scalar field."))
        self.assertEqual(extract_html_headings("<h2>Gradients</h2><p>Generate the definition</p>"), ["Gradients"])
        self.assertTrue(is_heading_only_outline("<h2>Gradients</h2><p>Generate the definition</p>", ["Gradients"]))
        self.assertFalse(
            is_heading_only_outline(
                "<h2>Gradients</h2><p>The gradient generalizes the derivative to functions of several variables.</p>",
                ["Gradients"],
            )
        )


class _FakeResult:
    def __init__(self, row):
        self._row = row

    async def single(self):
        return self._row


class _FakeAsyncTransaction:
    def __init__(self, staging_row):
        self.staging_row = staging_row
        self.queries = []
        self.committed = False

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False

    async def run(self, query, params=None):
        self.queries.append((query, params))
        if "MATCH (s:StagingItem" in query and 'status: "PENDING"' in query:
            return _FakeResult(self.staging_row)
        if "RETURN type(r) as rel_type" in query:
            return _FakeResult({"rel_type": "ENABLES"})
        return _FakeResult({"id": "gradients"})

    async def commit(self):
        self.committed = True


class _FakeAsyncSession:
    def __init__(self, staging_row):
        self.staging_row = staging_row
        self.tx = _FakeAsyncTransaction(staging_row)
        self.begin_calls = 0

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False

    async def run(self, query, params=None):
        return _FakeResult(self.staging_row)

    async def begin_transaction(self):
        # Mimics neo4j 6 AsyncSession.begin_transaction coroutine protocol
        self.begin_calls += 1
        return self.tx


class _FakeDriver:
    def __init__(self, session_obj):
        self._session = session_obj

    def session(self, **kwargs):
        return self._session


class TestStagingApproveAsyncTransaction(unittest.IsolatedAsyncioTestCase):
    async def test_approve_node_awaits_begin_transaction(self):
        row = {
            "type": "node",
            "data_str": json.dumps({
                "id": "gradients",
                "type": "Definition",
                "title": "Gradients",
                "content": "Vector of partial derivatives.",
                "parent_topic": "Calculus",
            }),
        }
        fake_session = _FakeAsyncSession(row)
        fake_driver = _FakeDriver(fake_session)

        async def _fake_embed(text):
            return [0.1, 0.2, 0.3]

        with patch.object(graph_service.db_manager, "get_driver", return_value=fake_driver), \
             patch.object(graph_service, "get_embedding", side_effect=_fake_embed):
            ok = await graph_service.approve_staging_item("item-node-1")

        self.assertTrue(ok)
        self.assertEqual(fake_session.begin_calls, 1)
        self.assertTrue(fake_session.tx.committed)
        self.assertTrue(any('SET s.status = "APPROVED"' in q for q, _ in fake_session.tx.queries))

    async def test_approve_edge_with_upgrade_cleans_relates_to(self):
        row = {
            "type": "edge",
            "data_str": json.dumps({
                "source_id": "backpropagation",
                "target_id": "stochastic_gradient_descent",
                "predicate": "ENABLES",
                "confidence": 0.9,
                "upgrades_edge": {
                    "source_id": "backpropagation",
                    "target_id": "stochastic_gradient_descent",
                    "predicate": "RELATES_TO",
                },
            }),
        }
        fake_session = _FakeAsyncSession(row)
        fake_driver = _FakeDriver(fake_session)

        with patch.object(graph_service.db_manager, "get_driver", return_value=fake_driver):
            ok = await graph_service.approve_staging_item("item-edge-1")

        self.assertTrue(ok)
        self.assertTrue(fake_session.tx.committed)
        self.assertTrue(any("DELETE old" in q for q, _ in fake_session.tx.queries))


class TestPredicateRegistryAndNormalization(unittest.TestCase):
    def test_canonical_seven_primitives(self):
        self.assertEqual(
            CANONICAL_PREDICATE_ORDER,
            ["ENABLES", "EXTENDS", "PART_OF", "EXEMPLIFIES", "CONTRADICTS", "ANALOGOUS_TO", "RELATES_TO"],
        )
        self.assertEqual(set(CANONICAL_PREDICATE_ORDER), ALLOWED_PREDICATES)
        for p in CANONICAL_PREDICATE_ORDER:
            self.assertIn("verbal", PREDICATE_SPECS[p])
            self.assertIn("inverseVerbal", PREDICATE_SPECS[p])

    def test_synonym_and_passive_normalization(self):
        c1 = normalize_edge_semantics("CAUSES", "a", "b")
        self.assertEqual(c1["predicate"], "ENABLES")
        self.assertEqual(c1["verbalLabel"], "causes")
        self.assertEqual((c1["source_id"], c1["target_id"]), ("a", "b"))

        c2 = normalize_edge_semantics("builds on", "a", "b")
        self.assertEqual(c2["predicate"], "EXTENDS")
        self.assertEqual(c2["verbalLabel"], "builds on")

        # AI staging mode keeps endpoints intact & flags review
        p_ai = normalize_edge_semantics("ENABLED_BY", "grad", "sgd", flip_on_passive=False)
        self.assertEqual(p_ai["predicate"], "ENABLES")
        self.assertEqual((p_ai["source_id"], p_ai["target_id"]), ("grad", "sgd"))
        self.assertEqual(p_ai["normalizedFrom"], "ENABLED_BY")
        self.assertTrue(p_ai["needsDirectionReview"])
        self.assertFalse(p_ai["wasFlipped"])

        # Explicit user passive mode swaps direction automatically
        p_user = normalize_edge_semantics("is enabled by", "sgd", "grad", flip_on_passive=True)
        self.assertEqual(p_user["predicate"], "ENABLES")
        self.assertEqual((p_user["source_id"], p_user["target_id"]), ("grad", "sgd"))
        self.assertTrue(p_user["wasFlipped"])

    def test_custom_verbal_phrase_inference_and_command_parse(self):
        custom = normalize_edge_semantics("prevents overfitting in", "dropout", "nn")
        self.assertEqual(custom["predicate"], "CONTRADICTS")
        self.assertEqual(custom["verbalLabel"], "prevents overfitting in")

        self.assertEqual(
            graph_service._parse_connect_command("SGD -> is enabled by -> Gradient"),
            ("SGD", "is enabled by", "Gradient"),
        )


class TestSecurityAndValidationGuards(unittest.TestCase):
    def test_upload_magic_byte_and_path_guards(self):
        ok_png, ext, fmt = validate_uploaded_image("chart.png", b"\x89PNG\r\n\x1a\n" + b"\x00" * 16)
        self.assertTrue(ok_png)
        self.assertEqual((ext, fmt), (".png", "png"))

        ok_spoof, err_spoof, _ = validate_uploaded_image("evil.png", b"<script>alert(1)</script>")
        self.assertFalse(ok_spoof)
        self.assertIn("not a valid", err_spoof)

        ok_noext, err_noext, _ = validate_uploaded_image("noext", b"\x89PNG\r\n\x1a\n" + b"\x00" * 16)
        self.assertFalse(ok_noext)
        self.assertIn("extension", err_noext)

        ok_big, err_big, _ = validate_uploaded_image("big.png", b"\x89PNG\r\n\x1a\n" + b"0" * (11 * 1024 * 1024))
        self.assertFalse(ok_big)
        self.assertIn("10MB", err_big)

        with tempfile.TemporaryDirectory() as tmpdir:
            p = os.path.join(tmpdir, "sample.png")
            with open(p, "wb") as f:
                f.write(b"x")
            self.assertFalse(safe_delete_upload("../outside.png", tmpdir))
            self.assertTrue(safe_delete_upload("sample.png", tmpdir))
            self.assertFalse(os.path.exists(p))

    def test_readonly_cypher_validator(self):
        q1 = graph_service.validate_readonly_cypher("MATCH (n:MicroBlock) RETURN n")
        self.assertIn("LIMIT 25", q1)

        # Keywords inside quoted literals must remain allowed in read queries
        q2 = graph_service.validate_readonly_cypher("MATCH (n:MicroBlock) WHERE n.title CONTAINS 'DELETE' RETURN n LIMIT 5")
        self.assertIn("LIMIT 5", q2)

        for bad in [
            "",
            "MATCH (n) DETACH DELETE n RETURN count(n)",
            "CREATE (n:Topic {name: 'x'}) RETURN n",
            "MATCH (n) SET n.x = 1 RETURN n",
            "MATCH (n) RETURN n; DELETE n",
            "I cannot write that query for you.",
            "CALL dbms.components() YIELD name RETURN name",
        ]:
            with self.assertRaises(ValueError):
                graph_service.validate_readonly_cypher(bad)


class TestDeepOptimizationParsingAndAsync(unittest.IsolatedAsyncioTestCase):
    def test_parse_deep_proposals_handles_ids_titles_passive_and_upgrades(self):
        nodes = [
            {"id": "gradient", "title": "Gradient Vector", "type": "Definition"},
            {"id": "sgd", "title": "Stochastic Gradient Descent", "type": "Feature"},
            {"id": "momentum", "title": "Momentum", "type": "Feature"},
        ]
        edges = [
            {"source": "sgd", "target": "momentum", "predicate": "RELATES_TO"},
            {"source": "gradient", "target": "sgd", "predicate": "ENABLES"},
        ]
        llm_json = json.dumps({
            "proposals": [
                # Uses passive predicate & human titles instead of raw IDs -> should flip and normalize
                {
                    "type": "edge",
                    "data": {
                        "source_id": "Momentum",
                        "target_id": "Stochastic Gradient Descent",
                        "predicate": "EXTENDED_BY",
                        "confidence": "1.25",
                        "rationale": "Momentum refines SGD updates.",
                    },
                },
                # Already exists as exact (gradient, sgd, ENABLES) -> should skip
                {
                    "type": "edge",
                    "data": {
                        "source_id": "gradient",
                        "target_id": "sgd",
                        "predicate": "ENABLES",
                        "confidence": 0.9,
                    },
                },
                # Invalid self-loop & unknown endpoint -> should ignore safely
                {"type": "edge", "data": {"source_id": "sgd", "target_id": "sgd", "predicate": "ENABLES"}},
                {"type": "edge", "data": {"source_id": "sgd", "target_id": "missing_node", "predicate": "ENABLES"}},
            ]
        })

        proposals, stats = optimization_service._parse_and_filter_deep_proposals(llm_json, nodes, edges)
        self.assertEqual(len(proposals), 1)
        p0 = proposals[0]["data"]
        self.assertEqual((p0["source_id"], p0["target_id"]), ("sgd", "momentum"))
        self.assertEqual(p0["predicate"], "EXTENDS")
        self.assertEqual(p0["confidence"], 1.0)
        self.assertIn("upgrades_edge", p0)
        self.assertEqual(stats["upgrades"], 1)
        self.assertEqual(stats["existing"], 1)
        self.assertEqual(stats["invalid"], 2)

    async def test_run_deep_analysis_executes_without_unbound_error(self):
        nodes_rows = [
            {"id": "gradient", "type": "Definition", "title": "Gradient", "content": "Rate of change", "topic": "Calc"},
            {"id": "backprop", "type": "Feature", "title": "Backprop", "content": "Chain rule pass", "topic": "NN"},
        ]
        edges_rows = []

        class _ListResult:
            def __init__(self, rows):
                self._iter = iter(rows)

            def __aiter__(self):
                return self

            async def __anext__(self):
                try:
                    return next(self._iter)
                except StopIteration:
                    raise StopAsyncIteration

        class _DeepSession:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def run(self, query, params=None):
                if "RETURN b.id" in query:
                    return _ListResult(nodes_rows)
                return _ListResult(edges_rows)

        class _DeepDriver:
            def session(self, **kwargs):
                return _DeepSession()

        llm_reply = json.dumps({
            "proposals": [{
                "type": "edge",
                "data": {
                    "source_id": "gradient",
                    "target_id": "backprop",
                    "predicate": "ENABLES",
                    "verbalLabel": "enables",
                    "rationale": "Gradients power parameter updates in backprop.",
                    "confidence": 0.91,
                },
            }]
        })

        with patch.object(optimization_service.db_manager, "get_driver", return_value=_DeepDriver()), \
             patch.object(optimization_service, "run_llm_task", return_value=llm_reply), \
             patch.object(optimization_service, "add_to_staging", return_value=1) as mock_add:
            added = await optimization_service.run_deep_analysis()

        self.assertEqual(added, 1)
        mock_add.assert_called_once()
        st = optimization_service.get_deep_analysis_status()
        self.assertEqual(st["status"], "completed")
        self.assertEqual(st["added_count"], 1)


class TestStagingDependencyOrderAndResolution(unittest.TestCase):
    def test_topological_order_and_readiness_classification(self):
        items = [
            # Intentionally place blocked/waiting edges BEFORE prerequisite nodes (simulating reverse timestamp)
            {
                "id": "edge-blocked",
                "type": "edge",
                "createdAt": "2026-12-14T10:00:01",
                "data": {"source_id": "gone_node", "target_id": "live_a", "predicate": "ENABLES"},
            },
            {
                "id": "edge-waiting",
                "type": "edge",
                "createdAt": "2026-12-14T10:00:02",
                "data": {"source_id": "pend_high", "target_id": "live_a", "predicate": "EXTENDS"},
            },
            {
                "id": "edge-ready",
                "type": "edge",
                "createdAt": "2026-12-14T10:00:03",
                "data": {"source_id": "live_a", "target_id": "live_b", "predicate": "RELATES_TO"},
            },
            {
                "id": "node-solo",
                "type": "node",
                "createdAt": "2026-12-14T10:00:04",
                "data": {"id": "pend_solo", "title": "Solo Node", "parent_topic": "ML"},
            },
            {
                "id": "node-prereq",
                "type": "node",
                "createdAt": "2026-12-14T10:00:05",
                "data": {"id": "pend_high", "title": "High Prereq", "parent_topic": "ML"},
            },
        ]
        live = {
            "live_a": {"id": "live_a", "title": "Live A"},
            "live_b": {"id": "live_b", "title": "Live B"},
        }
        pending = {
            "pend_solo": {"id": "pend_solo", "title": "Solo Node", "topicName": "ML", "stagingId": "node-solo"},
            "pend_high": {"id": "pend_high", "title": "High Prereq", "topicName": "ML", "stagingId": "node-prereq"},
        }
        dismissed = {
            "gone_node": {"id": "gone_node", "title": "Gone Node", "topicName": "ML", "stagingId": "old-dis"},
        }

        ordered = graph_service.compute_staging_dependencies_and_order(items, live, pending, dismissed)
        ordered_ids = [x["id"] for x in ordered]
        self.assertEqual(
            ordered_ids,
            ["node-prereq", "node-solo", "edge-ready", "edge-waiting", "edge-blocked"],
        )
        self.assertEqual(ordered[0]["dependencyStatus"]["unlocksCount"], 1)
        self.assertEqual(ordered[2]["dependencyStatus"]["readiness"], "ready")
        self.assertEqual(ordered[3]["dependencyStatus"]["readiness"], "waiting_for_nodes")
        self.assertEqual(ordered[3]["dependencyStatus"]["missingPendingNodes"][0]["stagingId"], "node-prereq")
        self.assertEqual(ordered[4]["dependencyStatus"]["readiness"], "blocked_missing")
        self.assertTrue(ordered[4]["dependencyStatus"]["missingNodes"][0]["wasDismissed"])


if __name__ == "__main__":
    unittest.main()
