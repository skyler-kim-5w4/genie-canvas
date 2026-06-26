#!/usr/bin/env bash
# Serve GLM-5.1-FP8 with vLLM on a RunPod pod (8×H200). Copy onto the pod.
# Requires: VLLM_API_KEY (bearer token you choose), HF_TOKEN (to pull weights).
set -euo pipefail

: "${VLLM_API_KEY:?set VLLM_API_KEY to a strong secret}"
MODEL="${MODEL:-zai-org/GLM-5.1-FP8}"
SERVED_NAME="${SERVED_NAME:-glm-5.1-fp8}"
TP="${TENSOR_PARALLEL_SIZE:-8}"
PORT="${PORT:-8000}"

# FP8 needs DeepGEMM; install if the helper is present and not yet installed.
if command -v install_deepgemm.sh >/dev/null 2>&1; then
  python -c "import deep_gemm" 2>/dev/null || install_deepgemm.sh
fi

exec vllm serve "$MODEL" \
  --tensor-parallel-size "$TP" \
  --tool-call-parser glm47 \
  --reasoning-parser glm45 \
  --enable-auto-tool-choice \
  --chat-template-content-format=string \
  --served-model-name "$SERVED_NAME" \
  --api-key "$VLLM_API_KEY" \
  --port "$PORT"
