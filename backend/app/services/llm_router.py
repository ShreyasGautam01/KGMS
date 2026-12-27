import os
import asyncio
import logging
import litellm
from app.config import settings

logger = logging.getLogger("kgms.llm_router")

# Silence verbose logging
litellm.set_verbose = False

def configure_keys():
    if settings.GEMINI_API_KEY:
        os.environ["GEMINI_API_KEY"] = settings.GEMINI_API_KEY
    if settings.GROQ_API_KEY:
        os.environ["GROQ_API_KEY"] = settings.GROQ_API_KEY
    if settings.COHERE_API_KEY:
        os.environ["COHERE_API_KEY"] = settings.COHERE_API_KEY

# Ordered fallback chains per task using active Gemini and Groq models
TASK_ROUTING = {
    "extract_components": {
        "models": [
            "gemini/gemini-2.5-flash",
            "gemini/gemini-flash-latest",
            "groq/openai/gpt-oss-120b",
            "groq/qwen/qwen3.8-27b",
        ],
    },
    "parse_image": {
        "models": [
            "gemini/gemini-2.5-flash",
            "gemini/gemini-flash-latest",
            "gemini/gemini-2.5-pro",
        ],
    },
    "translate_query": {
        "models": [
            "groq/openai/gpt-oss-120b",
            "groq/qwen/qwen3.8-27b",
            "gemini/gemini-2.5-flash",
            "gemini/gemini-flash-latest",
        ],
    },
    "classify_node": {
        "models": [
            "groq/openai/gpt-oss-120b",
            "groq/qwen/qwen3.8-27b",
            "gemini/gemini-2.5-flash",
            "gemini/gemini-flash-latest",
        ],
    },
    "deep_analysis": {
        "models": [
            "gemini/gemini-2.5-flash",
            "gemini/gemini-flash-latest",
            "groq/openai/gpt-oss-120b",
            "groq/qwen/qwen3.8-27b",
        ],
    },
    "synthesize_from_sources": {
        "models": [
            "gemini/gemini-2.5-flash",
            "gemini/gemini-flash-latest",
            "groq/openai/gpt-oss-120b",
            "groq/qwen/qwen3.8-27b",
        ],
    },
}

def is_model_available(model_name: str) -> bool:
    if not model_name:
        return False
    if model_name.startswith("gemini/") and not settings.GEMINI_API_KEY:
        return False
    if model_name.startswith("groq/") and not settings.GROQ_API_KEY:
        return False
    return True

async def run_llm_task(task_name: str, messages: list, response_format: dict = None, **kwargs) -> str:
    """
    Runs an LLM completion task across an ordered list of primary and fallback
    models, automatically skipping providers without API keys and falling back on
    runtime rate limits, outages, or unavailable models.
    """
    configure_keys()

    routing = TASK_ROUTING.get(task_name)
    if not routing:
        raise ValueError(f"Unknown task name: {task_name}")

    candidate_models = [m for m in routing.get("models", []) if is_model_available(m)]
    if not candidate_models:
        raise ValueError(
            f"Cannot run task '{task_name}': No available API keys for configured models "
            f"({routing.get('models', [])}). Please fill them in your backend/.env file."
        )

    last_error = None
    per_call_timeout = float(kwargs.pop("timeout", 25.0))
    for model_name in candidate_models:
        try:
            logger.info(f"Running LLM task '{task_name}' on model '{model_name}'...")
            response = await asyncio.wait_for(
                litellm.acompletion(
                    model=model_name,
                    messages=messages,
                    response_format=response_format,
                    timeout=per_call_timeout,
                    **kwargs,
                ),
                timeout=per_call_timeout + 3.0,
            )
            content = response.choices[0].message.content
            if content:
                return content
            raise ValueError(f"Model '{model_name}' returned empty content.")
        except Exception as e:
            last_error = e
            logger.warning(f"Model '{model_name}' failed for task '{task_name}'. Error: {e}")

    logger.error(f"All candidate models failed for task '{task_name}': {last_error}")
    raise last_error
