import { describe, expect, it } from "vitest";
import { generateClientConfig } from "../src/generateConfig.js";
import type { CatalogEntry } from "../../catalog-builder/src/types.js";
import { readFileSync } from "node:fs";
import { buildCatalogFromMarkdown } from "../../catalog-builder/src/buildCatalog.js";
import { readMetadataSidecars } from "../../catalog-builder/src/metadata.js";

const createEntry = (overrides: Partial<CatalogEntry> = {}): CatalogEntry => ({
  id: "github-owner-demo",
  name: "owner/demo",
  description: "Demo MCP server.",
  category: "Demo",
  source: {
    readmePath: "README.md",
    docsPath: null,
    featuredInReadme: true,
  },
  links: {
    primary: "https://github.com/owner/demo",
    repo: "https://github.com/owner/demo",
    homepage: null,
    docs: null,
    endpoint: null,
  },
  install: {
    commands: [],
    env: [],
    confidence: "medium",
  },
  transport: ["stdio"],
  auth: {
    type: "none",
    notes: [],
  },
  clients: [],
  tools: {
    count: null,
    names: [],
    source: "unknown",
  },
  license: "unknown",
  installReady: false,
  verifiedAt: null,
  health: {
    repoPublic: null,
    packageFound: null,
    endpointReachable: null,
    lastCheckedAt: null,
  },
  verification: {
    status: "unknown",
    notes: [],
  },
  community: {
    maintainedBy: [],
    verifiedBy: [],
    claimed: false,
  },
  ...overrides,
});

describe("generateClientConfig", () => {
  it.each(["localcloud", "lc", "/opt/homebrew/bin/localcloud", "/home/linuxbrew/.linuxbrew/bin/localcloud"])("recognizes %s mcp as a stdio launch command", (command) => {
    const entry = createEntry({ install: { commands: [`${command} mcp`], env: [], confidence: "high" } });
    expect(generateClientConfig(entry, "cursor").config.mcpServers[entry.id]).toEqual({command, args: ["mcp"]});
  });

  it("does not launch the Cursor configuration installer as an MCP server", () => {
    const entry = createEntry({ install: { commands: ["lc mcp install --client cursor"], env: [], confidence: "low" } });
    expect(generateClientConfig(entry, "cursor").config.mcpServers[entry.id]).toEqual({command: "<command>", args: ["<args>"]});
  });

  it("generates runnable LocalCloud stdio JSON from the actual catalog entry and metadata", () => {
    const path = "docs/cloud-platforms--services.md";
    const result = buildCatalogFromMarkdown("", new Map([[path, readFileSync(path, "utf8")]]), readMetadataSidecars());
    const entry = result.entries.find(entry => entry.id === "github-localgcloud-localcloud-cli-46793d77")!;
    expect(entry.links.endpoint).toBeNull();
    expect(entry.links.docs).toBe("https://github.com/LocalGCloud/localcloud-cli#ai-agents--mcp");
    for (const client of ["claude", "cursor", "codex", "vscode"] as const) {
      const generated = generateClientConfig(entry, client);
      expect(JSON.parse(JSON.stringify(generated.config)).mcpServers[entry.id]).toEqual({command: "localcloud", args: ["mcp"]});
      expect(generated.confidence).toBe("high");
    }
  });

  it("generates Claude Desktop stdio config from install command and env", () => {
    const entry = createEntry({
      install: {
        commands: ["npx -y @owner/demo-mcp"],
        env: ["DEMO_API_KEY"],
        confidence: "medium",
      },
    });

    expect(generateClientConfig(entry, "claude")).toMatchObject({
      serverId: "github-owner-demo",
      client: "claude",
      confidence: "medium",
      config: {
        mcpServers: {
          "github-owner-demo": {
            command: "npx",
            args: ["-y", "@owner/demo-mcp"],
            env: {
              DEMO_API_KEY: "<DEMO_API_KEY>",
            },
          },
        },
      },
    });
  });

  it("generates Cursor-like remote HTTP config from endpoint when no install command exists", () => {
    const entry = createEntry({
      links: {
        primary: "https://github.com/owner/demo",
        repo: "https://github.com/owner/demo",
        homepage: null,
        docs: null,
        endpoint: "https://example.invalid/mcp",
      },
      install: {
        commands: [],
        env: [],
        confidence: "medium",
      },
      transport: ["streamable-http"],
    });

    const legacy = {
      serverId: "github-owner-demo",
      confidence: "medium",
      config: {
        mcpServers: {
          "github-owner-demo": {
            url: "https://example.invalid/mcp",
          },
        },
      },
      notes: [],
    };
    for (const client of ["claude", "cursor", "vscode"] as const) {
      expect(generateClientConfig(entry, client)).toEqual({ ...legacy, client });
    }
    expect(generateClientConfig(entry, "codex")).toEqual({
      ...legacy,
      client: "codex",
      format: "toml",
      filename: "config.toml",
      configText: '[mcp_servers."github-owner-demo"]\nurl = "https://example.invalid/mcp"\n',
      notes: [expect.stringMatching(/Merge.*existing.*config\.toml.*trusted-project.*whole-file.*plugin.*\.mcp\.json/)],
    });
  });

  it("quotes Codex TOML keys and escapes stdio values and env placeholders", () => {
    const entry = createEntry({
      id: 'demo."\\\n\t\u0000\u001f\u007f',
      install: {
        commands: ['node "demo\\\\path\\\"file\n\t\u0001\b\f\r\u007f"'],
        env: ['API.KEY"\\\n\t\u0000\u001f\u007f'],
        confidence: "low",
      },
      auth: { type: "unknown", notes: [] },
    });
    const generated = generateClientConfig(entry, "codex");
    expect(generated.configText).toBe(
      '[mcp_servers."demo.\\"\\\\\\n\\t\\u0000\\u001f\\u007f"]\n' +
      'command = "node"\n' +
      'args = ["demo\\\\path\\"file\\n\\t\\u0001\\b\\f\\r\\u007f"]\n' +
      '\n[mcp_servers."demo.\\"\\\\\\n\\t\\u0000\\u001f\\u007f".env]\n' +
      '"API.KEY\\"\\\\\\n\\t\\u0000\\u001f\\u007f" = "<API.KEY\\"\\\\\\n\\t\\u0000\\u001f\\u007f>"\n'
    );
    expect(generated.config).toEqual(generateClientConfig(entry, "cursor").config);
    expect(generated.confidence).toBe("low");
    expect(generated.notes.slice(0, -1)).toEqual([
      "Install confidence is low; verify this config before use.",
      "Authentication requirements are unknown.",
    ]);
    expect(generateClientConfig(createEntry({
      install: { commands: ["demo-mcp"], env: [], confidence: "medium" },
    }), "codex").configText).toBe(
      '[mcp_servers."github-owner-demo"]\ncommand = "demo-mcp"\nargs = []\n'
    );
    expect(generateClientConfig(createEntry(), "codex").configText).toBe(
      '[mcp_servers."github-owner-demo"]\ncommand = "<command>"\nargs = ["<args>"]\n'
    );
  });

  it("falls back when install commands are setup steps instead of launch commands", () => {
    const entry = createEntry({
      install: {
        commands: [
          "git clone https://github.com/owner/demo.git && cd demo && npm install && npm run build",
        ],
        env: [],
        confidence: "low",
      },
    });

    const config = generateClientConfig(entry, "claude");

    expect(config.config).toEqual({
      mcpServers: {
        "github-owner-demo": {
          command: "<command>",
          args: ["<args>"],
        },
      },
    });
    expect(config.notes).toContain(
      "Install commands look like setup steps; provide the server launch command before use."
    );
    const codex = generateClientConfig(entry, "codex");
    expect(codex.config).toEqual(config.config);
    expect(codex.notes.slice(0, -1)).toEqual(config.notes);
    expect(codex.configText).toBe(
      '[mcp_servers."github-owner-demo"]\ncommand = "<command>"\nargs = ["<args>"]\n'
    );
  });
});
