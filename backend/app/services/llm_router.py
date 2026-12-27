import asyncio
import logging
import os
import litellm
from app.config import settings

logger = logging.getLogger("kgms.llm_router")
litellm.set_verbose = False

_GEMINI_FIRST = ["gemini/gemini-2.5-flash", "gemini/gemini-flash-latest", "groq/openai/gpt-oss-120b", "groq/qwen/qwen3.8-27b"]
_GROQ_FIRST = ["groq/openai/gpt-oss-120b", "groq/qwen/qwen3.8-27b", "gemini/gemini-2.5-flash", "gemini/gemini-flash-latest"]

TASK_ROUTING = {
    "extract_components": {"models": _GEMINI_FIRST},
    "parse_image": {"models": ["gemini/gemini-2.5-flash", "gemini/gemini-flash-latest", "gemini/gemini-2.5-pro"]},
    "translate_query": {"models": _GROQ_FIRST},
    "classify_node": {"models": _GROQ_FIRST},
    "deep_analysis": {"models": _GEMINI_FIRST},
    "synthesize_from_sources": {"models": _GEMINI_FIRST},
}


def configure_keys():
    for name in ("GEMINI_API_KEY", "GROQ_API_KEY", "COHERE_API_KEY"):
        val = getattr(settings, name, "")
        if val:
            os.environ[name] = val


def is_model_available(model_name: str) -> bool:
    if not model_name:
        return False
    if model_name.startswith("gemini/"):
        return bool(settings.GEMINI_API_KEY)
    if model_name.startswith("groq/"):
        return bool(settings.GROQ_API_KEY)
    return True


async def run_llm_task(task_name: str, messages: list, response_format: dict = None, **kwargs) -> str:
    configure_keys()
    routing = TASK_ROUTING.get(task_name)
    if not routing:
        raise ValueError(f"Unknown task name: {task_name}")

    candidates = [m for m in routing["models"] if is_model_available(m)]
    if not candidates:
        raise ValueError(f"Cannot run task '{task_name}': No API keys for {routing['models']}. Fill backend/.env.")

    last_error = None
    per_call_timeout = float(kwargs.pop("timeout", 25.0))
    for model_name in candidates:
        try:
            logger.info("Running LLM task '%s' on '%s'...", task_name, model_name)
            resp = await asyncio.wait_for(
                litellm.acompletion(model=model_name, messages=messages, response_format=response_format, timeout=per_call_timeout, **kwargs),
                timeout=per_call_timeout + 3.0,
            )
            content = resp.choices[0].message.content
            if content:
                return content
            raise ValueError(f"Model '{model_name}' returned empty content.")
        except Exception as e:
            last_error = e
            logger.warning("Model '%s' failed for '%s': %s", model_name, task_name, e)

    logger.error("All candidate models failed for '%s': %s", task_name, last_error)
    raise last_error
