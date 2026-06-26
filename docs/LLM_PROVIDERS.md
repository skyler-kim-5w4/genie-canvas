# LLM setup — GLM-5.1

Everything talks to GLM-5.1 through one abstraction (`@anr/llm` → `GLMProvider`),
which is just the OpenAI SDK pointed at an OpenAI-compatible endpoint. Swapping
providers means changing `.env`, not code.

| Setup | base url | model | flavor | cost shape |
|---|---|---|---|---|
| **Z.ai (hosted)** | `https://api.z.ai/api/paas/v4` | `glm-5.1` | `openai` | per-token, no idle cost |
| OpenRouter (hosted) | `https://openrouter.ai/api/v1` | `z-ai/glm-5.1` | `openai` | per-token |
| RunPod pod (vLLM) | `http://<host>:8000/v1` | `glm-5.1-fp8` | `vllm` | ~$25–35/hr while warm |

`flavor` decides how thinking + structured output are expressed:
- `openai` → standard `tools` + `response_format` json_schema. No vLLM extras.
- `vllm` → `guided_json` + `chat_template_kwargs:{enable_thinking}` extra_body.

## A. Hosted (recommended for development)

1. Create an account at **https://z.ai** and generate an API key.
2. `cp .env.example .env`, then set `LLM_API_KEY` to your key. The Z.ai
   base url / model / flavor are already filled in.
3. Verify:
   ```bash
   pnpm --filter @anr/llm smoke
   ```
   Expect a `PONG` completion, a `notes.create` tool call, and a structured
   JSON object that passes zod.

> Secrets live only in `.env` (gitignored). Never put a key in code, a UISpec,
> a URL, or a log line.

## B. Self-hosted vLLM on RunPod (spec path, for later)

GLM-5.1 is a 754B / 40B-active MoE; FP8 weights are ~800GB, so it needs a
**multi-GPU pod kept warm** (serverless cold-loads for minutes — unsuitable).

- **Hardware:** FP8 → **8×H200 SXM5**. (No AWQ INT4 checkpoint is published for
  GLM-5.1 as of this writing; `nvidia/GLM-5.1-NVFP4` exists but needs Blackwell.)
- **Image:** `vllm/vllm-openai:glm51` (CUDA <13) or `glm51-cu130` (CUDA ≥13).
- **vLLM:** stable 0.19.0+. FP8 needs DeepGEMM (`install_deepgemm.sh`).

See `docs/RUNPOD.md` and `scripts/serve-vllm.sh`. After it's up:
```bash
# .env
LLM_BASE_URL=http://<POD_HOST>:8000/v1
LLM_API_KEY=<vLLM --api-key value>
LLM_MODEL=glm-5.1-fp8
LLM_FLAVOR=vllm
```
then `pnpm --filter @anr/llm smoke`.

Sources: vLLM GLM-5/5.1 recipe (docs.vllm.ai/projects/recipes), Z.ai developer
docs (docs.z.ai).
