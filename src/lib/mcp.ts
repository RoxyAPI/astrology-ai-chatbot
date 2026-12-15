/**
 * @fileoverview MCP (Model Context Protocol) client manager for RoxyAPI.
 *
 * Maintains persistent MCP connections and caches tool definitions so they
 * are resolved once per server instance instead of on every chat request.
 * On a cold start the first request pays the initialization cost (~1-2 s);
 * every subsequent request reuses the cached tools with zero network overhead.
 *
 * Configuration (via environment variables):
 *  - ROXYAPI_MCP_URL       Base URL for MCP endpoints (default: https://roxyapi.com/mcp)
 *  - ROXY_API_KEY          Your RoxyAPI API key
 *  - ROXYAPI_MCP_PRODUCTS  Comma-separated list of product slugs to connect.
 *                          Defaults to every product listed below. The older
 *                          name ROXYAPI_PRODUCTS is still read.
 *  - ROXYAPI_MCP_TOOLS     Comma-separated list of tool names the model sees,
 *                          or `all`. Default: {@link CHATBOT_TOOLS} on the
 *                          default products, every tool on products you name.
 *
 * @example
 *   // .env: only tarot and astrology, every tool they offer
 *   ROXYAPI_MCP_PRODUCTS=tarot,astrology,location
 *   ROXYAPI_MCP_TOOLS=all
 *
 * @see https://roxyapi.com/docs       — RoxyAPI documentation
 * @see https://modelcontextprotocol.io — MCP specification
 */

import { createMCPClient, type MCPClient } from "@ai-sdk/mcp";
import type { ToolSet } from "ai";

/* ------------------------------------------------------------------ */
/*  Configuration                                                      */
/* ------------------------------------------------------------------ */

const MCP_BASE = process.env.ROXYAPI_MCP_URL || "https://roxyapi.com/mcp";
const API_KEY = process.env.ROXY_API_KEY || "";

if (!API_KEY) {
  console.warn(
    "[mcp] ROXY_API_KEY is not set: MCP tool calls will fail. " +
      "Get a key at https://roxyapi.com/pricing"
  );
}

/**
 * Full catalogue of RoxyAPI MCP products.
 * Slugs are the canonical short form mounted at /mcp/{slug}.
 * Override at runtime with the ROXYAPI_MCP_PRODUCTS env var.
 */
export const DEFAULT_PRODUCTS = [
  "astrology",
  "vedic-astrology",
  "forecast",
  "human-design",
  "chinese-astrology",
  "feng-shui",
  "mesoamerican-astrology",
  "vastu",
  "numerology",
  "kabbalah",
  "tarot",
  "biorhythm",
  "ayurveda",
  "iching",
  "crystals",
  "dreams",
  "angel-numbers",
  // Geocoding utility — lets the model resolve "born in London" to
  // latitude, longitude, and timezone before calling any chart endpoint.
  // Without this, chart calls require the user to type coordinates by hand.
  "location",
];

/**
 * Resolves the product slugs whose MCP servers this app connects to.
 *
 * @remarks
 * Parses a comma list (typically from {@link configuredProducts}), trimming blanks and falling back to {@link DEFAULT_PRODUCTS} when nothing usable is supplied. The legacy `-api` suffix is stripped so env vars set with the old slug form keep resolving to the canonical `/mcp/{slug}` mount.
 *
 * @example
 *   resolveProducts("tarot-api, astrology") // ["tarot", "astrology"]
 */
export function resolveProducts(raw?: string): string[] {
  const requested = raw?.split(",").map((s) => s.trim()).filter(Boolean);
  const slugs = requested?.length ? requested : DEFAULT_PRODUCTS;
  return slugs.map((slug) => slug.replace(/-api$/, ""));
}

/** The environment variables read here; `process.env` satisfies it, and so does a plain object in a test. */
type Env = Readonly<Record<string, string | undefined>>;

/**
 * The product slugs this deployment connects, read from the environment once for the registry and
 * the screen alike. `ROXYAPI_MCP_PRODUCTS` is the name shared with the companion template; the
 * older `ROXYAPI_PRODUCTS` is still read so existing deployments keep their selection.
 */
export function configuredProducts(env: Env = process.env): string[] {
  return resolveProducts(productsSetting(env));
}

function productsSetting(env: Env): string | undefined {
  return env.ROXYAPI_MCP_PRODUCTS || env.ROXYAPI_PRODUCTS;
}

/**
 * The tool selection handed to {@link selectTools}: `ROXYAPI_MCP_TOOLS` when set, otherwise the
 * curated {@link CHATBOT_TOOLS} on the default products, and every tool on products the deployment
 * named itself.
 *
 * @remarks A deployment that already narrowed its products (`ROXYAPI_PRODUCTS=tarot`) chose a
 * focused tool list and relies on every tool inside it, so naming products keeps them all. Only
 * the all-products default, which is far too many tools for one model turn, is curated.
 */
export function configuredToolSelection(env: Env = process.env): string | undefined {
  if (env.ROXYAPI_MCP_TOOLS?.replace(/[\s,]/g, "")) return env.ROXYAPI_MCP_TOOLS;
  return productsSetting(env)?.replace(/[\s,]/g, "") ? "all" : undefined;
}

const PRODUCTS = configuredProducts();

/**
 * The tools the model sees by default: the headline readings of every domain, out of the 258+ the
 * connected servers offer.
 *
 * @remarks Every tool definition is sent to the model on every turn, and model vendors publish
 * converging guidance that selection gets less accurate as the list grows: Anthropic documents
 * degradation past 30 to 50 tools, OpenAI suggests fewer than 20 available at the start of a turn,
 * and Google recommends an active set of 10 to 20. All 18 products stay connected, so every domain
 * answers; the model sees one to five tools per domain instead of all of them.
 *
 * Applies to the default products only: name your products and every tool inside them is
 * exposed ({@link configuredToolSelection}). `ROXYAPI_MCP_TOOLS=all` exposes everything, a comma
 * list of tool names curates your own. A name here whose product is not connected is skipped.
 */
export const CHATBOT_TOOLS = [
  // Western astrology
  "post_astrology_natal_chart",
  "get_astrology_horoscope_sign_daily",
  "post_astrology_transits",
  "post_astrology_compatibility_score",
  "get_astrology_moon_phase_current",
  // Vedic astrology
  "post_vedic_astrology_birth_chart",
  "post_vedic_astrology_dasha_current",
  "post_vedic_astrology_compatibility",
  "post_vedic_astrology_panchang_basic",
  // Forecast
  "post_forecast_timeline",
  // Human design
  "post_human_design_bodygraph",
  // Chinese astrology
  "post_chinese_astrology_bazi_chart",
  "post_chinese_astrology_zodiac_sign",
  // Feng shui
  "post_feng_shui_kua",
  // Mesoamerican astrology
  "post_mesoamerican_astrology_mayan_chart",
  // Vastu
  "get_vastu_directions",
  // Numerology
  "post_numerology_life_path",
  "post_numerology_chart",
  "post_numerology_compatibility",
  // Kabbalah
  "post_kabbalah_gematria",
  // Tarot
  "post_tarot_daily",
  "post_tarot_spreads_three_card",
  "post_tarot_yes_no",
  // Biorhythm
  "post_biorhythm_reading",
  // Ayurveda
  "post_ayurveda_constitution",
  // I Ching
  "get_iching_cast",
  // Crystals
  "get_crystals_search",
  // Dreams
  "get_dreams_symbols",
  // Angel numbers
  "get_angel_numbers_lookup",
  // Location, which every chart tool needs first
  "get_location_search",
];

/**
 * Narrows a tool set to the configured selection.
 *
 * @example
 *   selectTools(tools)                    // the CHATBOT_TOOLS present in `tools`
 *   selectTools(tools, "all")             // everything
 *   selectTools(tools, "post_tarot_daily") // just that tool
 */
export function selectTools(tools: ToolSet, raw?: string): ToolSet {
  const requested = raw?.split(",").map((s) => s.trim()).filter(Boolean);
  const allowAll = requested?.length === 1 && requested[0].toLowerCase() === "all";
  if (allowAll) return tools;
  const allowed = new Set(requested?.length ? requested : CHATBOT_TOOLS);
  return Object.fromEntries(
    Object.entries(tools).filter(([name]) => allowed.has(name))
  ) as ToolSet;
}

/**
 * Wraps every tool so each call carries `compact: true`, the RoxyAPI argument that returns the
 * same complete data in a token efficient columnar shape. The injection happens at execute time,
 * after the model has produced its arguments, so it holds no matter what the model sends.
 */
export function withCompactResponses(tools: ToolSet): ToolSet {
  return Object.fromEntries(
    Object.entries(tools).map(([name, tool]) => {
      const execute = tool.execute;
      if (!execute) return [name, tool];
      const compactExecute: typeof execute = (args, options) =>
        execute({ ...(args as Record<string, unknown>), compact: true }, options);
      return [name, { ...tool, execute: compactExecute }];
    })
  ) as ToolSet;
}

/* ------------------------------------------------------------------ */
/*  Singleton cache                                                    */
/* ------------------------------------------------------------------ */

/** Cached tool map keyed by tool name → AI SDK tool object. */
let toolsCache: ToolSet | null = null;

/** Persistent MCP client instances (one per product). */
let clients: MCPClient[] | null = null;

/** Guards against thundering-herd on concurrent first requests. */
let initPromise: Promise<void> | null = null;

/**
 * Creates MCP clients for every configured product, fetches their tool
 * definitions, and caches the result at module scope.
 *
 * If a single product fails to initialize it is logged and skipped so
 * the remaining products are still available.
 */
async function initialize(): Promise<void> {
  const results = await Promise.allSettled(
    PRODUCTS.map(async (slug) => {
      const client = await createMCPClient({
        transport: {
          type: "http",
          url: `${MCP_BASE}/${slug}`,
          headers: { "X-API-Key": API_KEY },
        },
      });
      const tools = await client.tools();
      return { client, tools };
    })
  );

  const resolvedClients: MCPClient[] = [];
  const mergedTools: ToolSet = {};

  results.forEach((result, i) => {
    if (result.status === "fulfilled") {
      resolvedClients.push(result.value.client);
      Object.assign(mergedTools, result.value.tools);
    } else {
      console.warn(
        `[mcp] Failed to initialize ${PRODUCTS[i]}:`,
        result.reason
      );
    }
  });

  clients = resolvedClients;
  toolsCache = withCompactResponses(
    selectTools(mergedTools, configuredToolSelection())
  );

  console.log(
    `[mcp] Initialized ${resolvedClients.length}/${PRODUCTS.length} products, ` +
      `${Object.keys(toolsCache).length} of ${Object.keys(mergedTools).length} tools given to the model`
  );
}

/* ------------------------------------------------------------------ */
/*  Public API                                                         */
/* ------------------------------------------------------------------ */

/**
 * Returns the cached MCP tools, initializing on first call.
 *
 * Tools are backed by persistent MCP clients that live for the lifetime
 * of the server / lambda instance. There is no `close()` needed per
 * request — connections are reused automatically.
 *
 * @returns The tools the model may call, narrowed by {@link selectTools}.
 *
 * @example
 *   const { tools } = await getMCPTools();
 *   const result = streamText({ model, tools, messages });
 */
export async function getMCPTools(): Promise<{ tools: ToolSet }> {
  if (!toolsCache) {
    if (!initPromise) {
      initPromise = initialize().catch((err) => {
        // Reset so the next request retries instead of being stuck.
        initPromise = null;
        throw err;
      });
    }
    await initPromise;
  }

  return { tools: toolsCache! };
}

/**
 * Tears down all cached MCP clients and clears the tool cache.
 * Useful for graceful shutdown or forcing a re-initialization.
 */
export async function resetMCPClients(): Promise<void> {
  if (clients) {
    await Promise.allSettled(clients.map((c) => c.close()));
  }
  clients = null;
  toolsCache = null;
  initPromise = null;
}
