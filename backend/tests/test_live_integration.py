"""
End-to-end live integration tests against http://localhost:5173/api (Vite -> FastAPI -> Neo4j).
Run directly: python tests/test_live_integration.py
Or via unittest with KGMS_RUN_LIVE_TESTS=1.
"""
import os
import uuid
import unittest
import httpx

BASE = os.environ.get("KGMS_TEST_BASE_URL", "http://localhost:5173/api")


@unittest.skipUnless(
    os.environ.get("KGMS_RUN_LIVE_TESTS") == "1" or __name__ == "__main__",
    "Set KGMS_RUN_LIVE_TESTS=1 to run live integration tests against local Neo4j stack",
)
class TestLiveKGMSStack(unittest.TestCase):
    def test_full_learning_workflow_lifecycle(self):
        created_note_ids = []
        created_node_ids = []
        created_edges = []

        with httpx.Client(base_url=BASE, timeout=90.0) as client:
            pre_existing_staging_ids = {it["id"] for it in client.get("/staging").json()}
            try:
                # 1. Health check
                r_health = client.get("/health")
                self.assertEqual(r_health.status_code, 200, r_health.text)
                self.assertEqual(r_health.json()["neo4j"], "online")

                # 2. Duplicate note creation auto-disambiguation + image persistence + 409 conflict
                r1 = client.post("/notes", json={"title": "Untitled Note", "content": "<h2>Gradient Flow</h2><p>Initial note</p>", "images": []})
                self.assertEqual(r1.status_code, 200, r1.text)
                n1 = r1.json()
                created_note_ids.append(n1["id"])

                r2 = client.post("/notes", json={"title": "Untitled Note", "content": "<p>Second</p>", "images": []})
                self.assertEqual(r2.status_code, 200, r2.text)
                n2 = r2.json()
                created_note_ids.append(n2["id"])
                self.assertNotEqual(n1["title"], n2["title"])

                r_upd = client.put(f"/notes/{n1['id']}", json={
                    "title": n1["title"],
                    "content": "<h2>Gradient Flow</h2><p>Updated note</p>",
                    "images": ["/uploads/sample_diagram.png"],
                })
                self.assertEqual(r_upd.status_code, 200)
                self.assertEqual(r_upd.json()["images"], ["/uploads/sample_diagram.png"])

                # Upload security check: spoofed text file with .png extension must return 400
                r_spoof = client.post(
                    "/notes/upload-image",
                    files={"file": ("spoof.png", b"not really an image", "image/png")},
                )
                self.assertEqual(r_spoof.status_code, 400)

                r_409 = client.put(f"/notes/{n2['id']}", json={"title": n1["title"], "content": "conflict"})
                self.assertEqual(r_409.status_code, 409)

                # 3. Manual node CRUD + CLI commands (including natural verbal & passive flip) + Topic-to-Topic edge
                r_preds = client.get("/graph/predicates")
                self.assertEqual(r_preds.status_code, 200)
                self.assertEqual(len(r_preds.json()), 7)

                r_node = client.post("/graph/nodes", json={
                    "topic_name": n1["title"],
                    "type": "Definition",
                    "title": "SM2 Recall Concept",
                    "content": "Core concept used to verify SM-2 scheduling and manual edits.",
                })
                self.assertEqual(r_node.status_code, 200, r_node.text)
                node1_id = r_node.json()["data"]["id"]
                created_node_ids.append(node1_id)

                r_cmd_node = client.post("/graph/command", json={
                    "command": f"/node {n2['title']} | Example | SM2 Applied Case | Practical recall example."
                })
                self.assertEqual(r_cmd_node.status_code, 200, r_cmd_node.text)
                node2_id = r_cmd_node.json()["node"]["data"]["id"]
                created_node_ids.append(node2_id)

                # Verify PUT /notes/{id} preserves exact subNodeCount after MicroBlock creation
                r_put_count = client.put(f"/notes/{n1['id']}", json={
                    "title": n1["title"],
                    "content": "<h2>Gradient Flow</h2><p>Updated note</p>",
                    "images": [],
                })
                self.assertEqual(r_put_count.status_code, 200)
                self.assertEqual(r_put_count.json()["subNodeCount"], 1)

                r_cmd_edge = client.post("/graph/command", json={
                    "command": f"{node2_id} -> is enabled by -> {node1_id}"
                })
                self.assertEqual(r_cmd_edge.status_code, 200, r_cmd_edge.text)
                self.assertEqual(r_cmd_edge.json()["edge"]["data"]["label"], "ENABLES")
                self.assertEqual(r_cmd_edge.json()["edge"]["data"]["source"], node1_id)
                self.assertTrue(r_cmd_edge.json()["edge"]["data"]["wasFlipped"])
                created_edges.append({"source_id": node1_id, "target_id": node2_id, "predicate": "ENABLES"})

                r_verbal_edge = client.post("/graph/command", json={
                    "command": f"{node2_id} -> builds on -> {node1_id}"
                })
                self.assertEqual(r_verbal_edge.status_code, 200, r_verbal_edge.text)
                self.assertEqual(r_verbal_edge.json()["edge"]["data"]["label"], "EXTENDS")
                self.assertEqual(r_verbal_edge.json()["edge"]["data"]["verbalLabel"], "builds on")

                # Update existing edge predicate, verbalLabel, rationale & verify PUT /graph/edges
                r_edge_upd = client.put("/graph/edges", json={
                    "source_id": node2_id,
                    "target_id": node1_id,
                    "old_predicate": "EXTENDS",
                    "new_predicate": "CONTRADICTS",
                    "verbalLabel": "challenges",
                    "rationale": "Verified edge update roundtrip",
                    "flip_direction": False,
                })
                self.assertEqual(r_edge_upd.status_code, 200, r_edge_upd.text)
                ed_u = r_edge_upd.json()["data"]
                self.assertEqual(ed_u["label"], "CONTRADICTS")
                self.assertEqual(ed_u["verbalLabel"], "challenges")
                self.assertEqual(ed_u["rationale"], "Verified edge update roundtrip")
                created_edges.append({"source_id": node2_id, "target_id": node1_id, "predicate": "CONTRADICTS"})

                r_topic_edge = client.post("/graph/command", json={
                    "command": f"topic:{n1['title']} -> works like -> topic:{n2['title']}"
                })
                self.assertEqual(r_topic_edge.status_code, 200, r_topic_edge.text)
                self.assertEqual(r_topic_edge.json()["edge"]["data"]["label"], "ANALOGOUS_TO")
                created_edges.append({"source_id": f"topic:{n1['title']}", "target_id": f"topic:{n2['title']}", "predicate": "ANALOGOUS_TO"})

                # 4. SM-2 Spaced Repetition Progression
                r_rev1 = client.post(f"/graph/nodes/{node1_id}/review", json={"recalled": True})
                self.assertEqual(r_rev1.status_code, 200)
                self.assertEqual(r_rev1.json()["reviewCount"], 1)
                self.assertEqual(r_rev1.json()["intervalDays"], 1)

                r_rev2 = client.post(f"/graph/nodes/{node1_id}/review", json={"recalled": True})
                self.assertEqual(r_rev2.status_code, 200)
                self.assertEqual(r_rev2.json()["reviewCount"], 2)
                self.assertEqual(r_rev2.json()["intervalDays"], 3)

                r_miss = client.post(f"/graph/nodes/{node1_id}/review", json={"recalled": False})
                self.assertEqual(r_miss.status_code, 200)
                self.assertEqual(r_miss.json()["reviewCount"], 0)
                self.assertEqual(r_miss.json()["intervalDays"], 0)

                # 5. Export Markdown & JSON
                r_md = client.get("/graph/export", params={"format": "markdown"})
                self.assertEqual(r_md.status_code, 200)
                self.assertIn("SM2 Recall Concept", r_md.text)
                self.assertIn("ENABLES", r_md.text)

                r_json = client.get("/graph/export", params={"format": "json"})
                self.assertEqual(r_json.status_code, 200)
                self.assertEqual(r_json.json()["format"], "json")

                # 6. Structural wildcard + Semantic search
                r_struct = client.post("/query/structural", json={"query": "Any -> ENABLES -> Any", "mode": "structural"})
                self.assertEqual(r_struct.status_code, 200)
                self.assertGreaterEqual(len(r_struct.json()["edges"]), 1)

                r_sem = client.post("/query", json={"query": "spaced repetition recall", "mode": "semantic"})
                self.assertEqual(r_sem.status_code, 200)
                self.assertGreaterEqual(len(r_sem.json()["nodes"]), 1)

                # Blank semantic query must return empty cleanly
                r_sem_blank = client.post("/query", json={"query": "   ", "mode": "semantic"})
                self.assertEqual(r_sem_blank.status_code, 200)
                self.assertEqual(r_sem_blank.json()["nodes"], [])

                # Consistency scan returns informative 200 check
                r_cons_scan = client.post("/optimize/quick-fix", json={"type": "consistency"})
                self.assertEqual(r_cons_scan.status_code, 200)
                self.assertEqual(r_cons_scan.json()["status"], "success")

                run_tag = uuid.uuid4().hex[:6]

                # 7. Trusted headings generation & Staging Approve lifecycle (isolated topic/heading)
                r_th = client.post("/knowledge/from-headings", json={
                    "topic_title": n1["title"],
                    "headings": ["Hebbian theory"],
                    "strict_trusted_only": True,
                    "include_wikipedia": True,
                    "queue_to_staging": True,
                })
                self.assertEqual(r_th.status_code, 200, r_th.text)
                th_data = r_th.json()
                self.assertGreaterEqual(len(th_data["sources"]), 1)
                self.assertGreaterEqual(len(th_data["sections"]), 1)
                self.assertGreaterEqual(len(th_data["nodes"]), 1)

                # Approve any newly staged nodes for this topic, verify 200 OK, and clean them up
                r_stg = client.get("/staging")
                self.assertEqual(r_stg.status_code, 200)
                staged_for_test = [
                    it for it in r_stg.json()
                    if it["type"] == "node" and it.get("data", {}).get("parent_topic") == n1["title"]
                ]
                staged_node_ids = set()
                for st_item in staged_for_test:
                    r_app = client.patch(f"/staging/{st_item['id']}/approve")
                    self.assertEqual(r_app.status_code, 200, r_app.text)
                    nid = st_item["data"]["id"]
                    staged_node_ids.add(nid)
                    created_node_ids.append(nid)

                # Dismiss any edge staging items referencing our synthetic nodes
                r_stg2 = client.get("/staging")
                for st_item in r_stg2.json():
                    if st_item["type"] == "edge":
                        d = st_item.get("data", {})
                        if d.get("source_id") in staged_node_ids or d.get("target_id") in staged_node_ids:
                            client.patch(f"/staging/{st_item['id']}/dismiss")

                # 8. Intent-aware Consolidate on empty note + child stub directive ('Generate the definition')
                r_n3 = client.post("/notes", json={"title": f"Test KL Topic {run_tag}", "content": "", "images": []})
                self.assertEqual(r_n3.status_code, 200, r_n3.text)
                n3 = r_n3.json()
                created_note_ids.append(n3["id"])

                r_stub = client.post("/graph/nodes", json={
                    "topic_name": n3["title"],
                    "type": "Definition",
                    "title": "Kullback-Leibler Divergence",
                    "content": "Generate the definition",
                })
                self.assertEqual(r_stub.status_code, 200, r_stub.text)
                stub_id = r_stub.json()["data"]["id"]
                created_node_ids.append(stub_id)

                r_cons = client.post(f"/consolidate/{n3['id']}")
                self.assertEqual(r_cons.status_code, 200, r_cons.text)
                cons_data = r_cons.json()
                self.assertEqual(cons_data["status"], "trusted_generated", cons_data)
                self.assertGreaterEqual(cons_data["added_to_staging"], 1)

                # Approve stub elaboration cleanly, then verify dependency metadata & include_dependencies approval
                r_stg3 = client.get("/staging")
                n3_items = [
                    it for it in r_stg3.json()
                    if (
                        (it["type"] == "node" and it.get("data", {}).get("parent_topic") == n3["title"])
                        or (it["type"] == "edge" and (
                            it.get("data", {}).get("source_id") == stub_id
                            or it.get("data", {}).get("target_id") == stub_id
                        ))
                    )
                ]
                # Ensure all node items precede any waiting edges in topological order
                node_indices = [idx for idx, it in enumerate(r_stg3.json()) if it["type"] == "node"]
                waiting_indices = [
                    idx for idx, it in enumerate(r_stg3.json())
                    if it["type"] == "edge" and (it.get("dependencyStatus") or {}).get("readiness") == "waiting_for_nodes"
                ]
                if node_indices and waiting_indices:
                    self.assertLess(max(node_indices), min(waiting_indices))

                # Approve stub elaboration first (or any edge waiting on stub via include_dependencies=true)
                waiting_for_n3 = [
                    it for it in r_stg3.json()
                    if it["type"] == "edge"
                    and (it.get("dependencyStatus") or {}).get("readiness") == "waiting_for_nodes"
                    and any(
                        m.get("id") in {it2.get("data", {}).get("id") for it2 in n3_items if it2["type"] == "node"}
                        for m in (it.get("dependencyStatus") or {}).get("missingPendingNodes", [])
                    )
                ]
                if waiting_for_n3:
                    w_edge = waiting_for_n3[0]
                    # Without include_dependencies, approving edge referencing a pending node raises 409 cleanly
                    r_409_dep = client.patch(f"/staging/{w_edge['id']}/approve")
                    self.assertEqual(r_409_dep.status_code, 409)
                    # With include_dependencies=true, deploys prerequisite node(s) + edge together cleanly
                    r_dep_ok = client.patch(f"/staging/{w_edge['id']}/approve", params={"include_dependencies": "true"})
                    self.assertEqual(r_dep_ok.status_code, 200, r_dep_ok.text)
                    self.assertGreaterEqual(len(r_dep_ok.json().get("approved_ids", [])), 2)
                    for dep_node in (w_edge.get("dependencyStatus") or {}).get("missingPendingNodes", []):
                        if dep_node.get("id"):
                            created_node_ids.append(dep_node["id"])
                    created_edges.append({
                        "source_id": w_edge["data"]["source_id"],
                        "target_id": w_edge["data"]["target_id"],
                        "predicate": w_edge["data"]["predicate"],
                    })

                # Clean up remaining synthetic staging items for n3 (verifying cascade dismissal)
                r_stg4 = client.get("/staging")
                did_test_flip = False
                for st_item in r_stg4.json():
                    d = st_item.get("data", {})
                    if st_item["type"] == "node" and d.get("parent_topic") == n3["title"]:
                        if d.get("id") == stub_id:
                            r_app_stub = client.patch(f"/staging/{st_item['id']}/approve")
                            self.assertEqual(r_app_stub.status_code, 200, r_app_stub.text)
                        else:
                            client.patch(f"/staging/{st_item['id']}/dismiss")
                    elif st_item["type"] == "edge" and (d.get("source_id") == stub_id or d.get("target_id") == stub_id):
                        if not did_test_flip and d.get("source_id") and d.get("target_id"):
                            r_flip = client.patch(f"/staging/{st_item['id']}", json={"flip_direction": True})
                            self.assertEqual(r_flip.status_code, 200, r_flip.text)
                            fd = r_flip.json()["data"]
                            self.assertEqual(fd["source_id"], d["target_id"])
                            self.assertEqual(fd["target_id"], d["source_id"])
                            did_test_flip = True
                        client.patch(f"/staging/{st_item['id']}/dismiss")

                # Verify restore-node endpoint on a newly dismissed synthetic node if present
                client.post(f"/staging/restore-node/{stub_id}")

            finally:
                for st_it in client.get("/staging").json():
                    if st_it["id"] not in pre_existing_staging_ids:
                        client.patch(f"/staging/{st_it['id']}/dismiss")
                for ed in created_edges:
                    client.request("DELETE", "/graph/edges", json=ed)
                for nid in created_node_ids:
                    client.delete(f"/graph/nodes/{nid}")
                for note_id in created_note_ids:
                    client.delete(f"/notes/{note_id}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
