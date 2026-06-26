# RunPod GLM-5.1 (vLLM) deployment — for later

The hosted path (docs/LLM_PROVIDERS.md §A) is recommended for development. Use
this when you want the spec's self-hosted GLM-5.1-FP8 on a dedicated pod.

## 1. Create a pod

- **GPU:** 8×H200 SXM5 (1,128GB total). FP8 weights ≈ 800GB.
- **Container disk / volume:** ≥ 800GB NVMe for the weights cache.
- **Image:** `vllm/vllm-openai:glm51` (or `glm51-cu130` for CUDA ≥13).
- **Expose** HTTP port `8000`.
- **Env on the pod:**
  - `HF_TOKEN` — to pull `zai-org/GLM-5.1-FP8` (gated/large).
  - `VLLM_API_KEY` — a strong secret you choose (becomes the bearer token).

## 2. Serve

Use `scripts/serve-vllm.sh` (copy onto the pod), which runs:

```bash
vllm serve zai-org/GLM-5.1-FP8 \
  --tensor-parallel-size 8 \
  --tool-call-parser glm47 \
  --reasoning-parser glm45 \
  --enable-auto-tool-choice \
  --chat-template-content-format=string \
  --served-model-name glm-5.1-fp8 \
  --api-key "$VLLM_API_KEY" \
  --port 8000
```

Notes:
- FP8 requires **DeepGEMM** — run `install_deepgemm.sh` (shipped in the image)
  before serving if not already present.
- Thinking mode is **on by default**; use `temperature=1.0`.
- `--api-key` is **mandatory** — without it the endpoint is publicly open.
- Keep the pod **warm**; the ~800GB cold load takes minutes.
- Known issue: GLM-5.1 tool-call parsing can fail intermittently near the
  ~200K context limit (vLLM issue #42400). Keep agent loops shallow.

## 3. Point the runtime at it

```bash
# .env  (root of this repo)
LLM_BASE_URL=http://<POD_PUBLIC_HOST>:8000/v1
LLM_API_KEY=<the same VLLM_API_KEY>
LLM_MODEL=glm-5.1-fp8
LLM_FLAVOR=vllm
```

Verify: `pnpm --filter @anr/llm smoke`.

Sources: https://docs.vllm.ai/projects/recipes/en/latest/GLM/GLM5.html ·
https://huggingface.co/zai-org/GLM-5.1-FP8
