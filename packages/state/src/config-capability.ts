import { z } from "zod";
import {
  assertManifest,
  type CapabilityManifest,
  type RuntimeCapability,
  type UISpec,
} from "@anr/protocol";
import type { StateStore } from "./store.js";

// Loose inputs: the form sends ALL its field values as one object (see the
// design-system FormContext), so we accept any string/boolean-ish map.
const SaveSetupInput = z.record(z.string(), z.unknown());
const SaveCredentialInput = z.object({
  service: z.string().optional(),
  username: z.string().optional(),
  password: z.string().optional(),
});
const DeleteCredentialInput = z.object({ service: z.string() });

/** Keys that hold secrets — never echoed back in results/UI. */
const SECRET_KEYS = /key|token|secret|password|pass/i;

interface Cred {
  service: string;
  username: string;
}
function credsOf(data: unknown): Cred[] {
  const c = (data as { credentials?: unknown })?.credentials;
  return Array.isArray(c) ? (c as Cred[]) : [];
}

/** The OpenClaw accounts canvas: saved accounts list (edit/delete) + add form. */
function credentialsSpec(data: unknown): UISpec {
  const creds = credsOf(data);
  const children: UISpec[] = [
    {
      type: "Row",
      id: "canvas-toolbar",
      children: [
        {
          type: "Button",
          props: { label: "← 캔버스 목록" },
          actions: { onPress: { kind: "tool", tool: "notes.search", args: { query: "" }, view: "notes.list" } },
        },
      ],
    },
    { type: "Heading", props: { text: "OpenClaw 계정" } },
    { type: "Text", props: { text: "OpenClaw가 사용할 계정이에요. 이 기기에만 저장됩니다." } },
  ];

  if (creds.length > 0) {
    children.push({
      type: "Section",
      props: { title: `저장된 계정 (${creds.length})` },
      children: [
        {
          type: "List",
          children: creds.map((c) => ({
            type: "ListItem" as const,
            id: c.service,
            props: { title: `${c.service} · ${c.username || "(아이디 없음)"}` },
            children: [
              {
                type: "Row" as const,
                children: [
                  {
                    type: "Button" as const,
                    props: { label: "🗑 삭제" },
                    actions: {
                      onPress: {
                        kind: "tool" as const,
                        tool: "config.deleteCredential",
                        args: { service: c.service },
                        view: "config.credentials",
                      },
                    },
                  },
                ],
              },
            ],
          })),
        },
      ],
    });
  } else {
    children.push({ type: "Text", props: { text: "아직 저장된 계정이 없어요." } });
  }

  children.push({
    type: "Section",
    props: { title: "계정 추가 / 수정" },
    children: [
      {
        type: "Field",
        props: { label: "서비스" },
        children: [{ type: "TextInput", id: "service", props: { placeholder: "예: telegram, gmail, github" } }],
      },
      {
        type: "Field",
        props: { label: "아이디 / 이메일" },
        children: [{ type: "TextInput", id: "username", props: { placeholder: "계정 아이디" } }],
      },
      {
        type: "Field",
        props: { label: "비밀번호 / 토큰" },
        children: [{ type: "TextInput", id: "password", props: { type: "password", placeholder: "●●●●●●" } }],
      },
      {
        type: "Button",
        props: { label: "저장" },
        actions: { onPress: { kind: "tool", tool: "config.saveCredential", view: "config.credentials" } },
      },
      { type: "Text", props: { text: "같은 서비스명으로 다시 저장하면 수정됩니다. 비밀번호/토큰은 평문으로 로컬 저장돼요." } },
    ],
  });

  return { type: "Screen", children };
}

function savedSpec(data: unknown): UISpec {
  const saved = (data as { saved?: unknown })?.saved;
  const list = Array.isArray(saved) ? saved.map(String) : [];
  return {
    type: "Screen",
    children: [
      {
        type: "Row",
        children: [
          {
            type: "Button",
            props: { label: "← 캔버스 목록" },
            actions: { onPress: { kind: "tool", tool: "notes.search", args: { query: "" }, view: "notes.list" } },
          },
        ],
      },
      { type: "Heading", props: { text: "✅ 저장되었습니다" } },
      {
        type: "Text",
        props: {
          text:
            list.length > 0
              ? `저장된 항목: ${list.join(", ")}`
              : "설정이 저장되었어요. (민감 정보는 로컬에만 저장됩니다.)",
        },
      },
    ],
  };
}

export const configManifest: CapabilityManifest = assertManifest({
  name: "config",
  displayName: "Settings",
  tools: [
    {
      name: "config.saveSetup",
      description: "Save initial app settings (language, API key, etc.) from the setup canvas.",
      input: SaveSetupInput,
      output: z.object({ ok: z.boolean(), saved: z.array(z.string()) }),
      sideEffect: "write",
    },
    {
      name: "config.saveCredential",
      description: "Save/update an account credential (service/username/password) for OpenClaw, stored locally.",
      input: SaveCredentialInput,
      output: z.object({ ok: z.boolean(), saved: z.array(z.string()), credentials: z.array(z.object({ service: z.string(), username: z.string() })) }),
      sideEffect: "write",
    },
    {
      name: "config.deleteCredential",
      description: "Delete a saved account credential by service name.",
      input: DeleteCredentialInput,
      output: z.object({ ok: z.boolean(), service: z.string(), credentials: z.array(z.object({ service: z.string(), username: z.string() })) }),
      sideEffect: "write",
    },
    {
      name: "config.getSettings",
      description: "Read non-secret app settings.",
      input: z.object({}),
      output: z.object({ settings: z.array(z.object({ key: z.string(), value: z.string() })) }),
      sideEffect: "read",
    },
    {
      name: "config.listCredentials",
      description: "List saved credential services (without secret values).",
      input: z.object({}),
      output: z.object({ credentials: z.array(z.object({ service: z.string(), username: z.string() })) }),
      sideEffect: "read",
    },
  ],
  resources: [],
  templates: [
    { id: "config.saved", intentHints: [], build: savedSpec },
    { id: "config.credentials", intentHints: [], build: credentialsSpec },
  ],
});

export function createConfigCapability(store: StateStore): RuntimeCapability {
  return {
    manifest: configManifest,
    async execute(tool, raw) {
      switch (tool) {
        case "config.saveSetup": {
          const args = SaveSetupInput.parse(raw ?? {});
          const saved: string[] = [];
          for (const [k, v] of Object.entries(args)) {
            if (v === undefined || v === null || v === "") continue;
            const value = typeof v === "boolean" ? String(v) : String(v);
            store.setSetting(k, value);
            // report key names only — never echo secret values
            saved.push(SECRET_KEYS.test(k) ? `${k} (●●●)` : k);
          }
          return { ok: true, saved };
        }
        case "config.saveCredential": {
          const a = SaveCredentialInput.parse(raw ?? {});
          const service = (a.service ?? "").trim();
          if (!service) return { ok: false, saved: [], credentials: store.listSecrets() };
          store.saveSecret(service, (a.username ?? "").trim(), a.password ?? "");
          return { ok: true, saved: [`${service} 계정`], credentials: store.listSecrets() };
        }
        case "config.deleteCredential": {
          const { service } = DeleteCredentialInput.parse(raw ?? {});
          const ok = store.deleteSecret(service);
          return { ok, service, credentials: store.listSecrets() };
        }
        case "config.getSettings":
          return { settings: store.allSettings() };
        case "config.listCredentials":
          return { credentials: store.listSecrets() };
        default:
          throw new Error(`unknown tool: ${tool}`);
      }
    },
    async readResource(name) {
      throw new Error(`unknown resource: ${name}`);
    },
  };
}
