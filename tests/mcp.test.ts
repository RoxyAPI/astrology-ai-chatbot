import type { ToolSet } from 'ai';
import { describe, expect, it } from 'vitest';
import {
  CHATBOT_TOOLS,
  DEFAULT_PRODUCTS,
  configuredProducts,
  configuredToolSelection,
  resolveProducts,
  selectTools,
  withCompactResponses,
} from '@/lib/mcp';

describe('resolveProducts', () => {
  it('falls back to the full catalogue when nothing is supplied', () => {
    expect(resolveProducts()).toEqual(DEFAULT_PRODUCTS);
  });

  it('parses a comma list into trimmed slugs', () => {
    expect(resolveProducts('tarot, astrology, numerology')).toEqual([
      'tarot',
      'astrology',
      'numerology',
    ]);
  });

  it('strips the legacy -api suffix so old slug forms keep working', () => {
    expect(resolveProducts('tarot-api,astrology-api')).toEqual(['tarot', 'astrology']);
  });

  it('drops blank entries left by stray commas', () => {
    expect(resolveProducts('tarot, ,numerology,')).toEqual(['tarot', 'numerology']);
  });

  it('treats an all-blank value as unset and returns the defaults', () => {
    expect(resolveProducts(' , ')).toEqual(DEFAULT_PRODUCTS);
    expect(resolveProducts('')).toEqual(DEFAULT_PRODUCTS);
  });
});

describe('withCompactResponses', () => {
  it('injects compact true into every tool call at execute time', async () => {
    let seen: Record<string, unknown> | null = null;
    const tools = {
      demo: {
        description: 'demo',
        inputSchema: {},
        execute: async (args: Record<string, unknown>) => {
          seen = args;
          return 'ok';
        },
      },
    };
    const wrapped = withCompactResponses(tools as never);
    await wrapped.demo.execute?.({ sign: 'aries' } as never, {} as never);
    expect(seen).toEqual({ sign: 'aries', compact: true });
  });

  it('passes tools without an execute through unchanged', () => {
    const tools = { bare: { description: 'no execute', inputSchema: {} } };
    const wrapped = withCompactResponses(tools as never);
    expect(wrapped.bare).toBe(tools.bare);
  });
});

describe('configuredProducts', () => {
  it('reads ROXYAPI_MCP_PRODUCTS', () => {
    expect(configuredProducts({ ROXYAPI_MCP_PRODUCTS: 'tarot,location' })).toEqual([
      'tarot',
      'location',
    ]);
  });

  it('still reads the older ROXYAPI_PRODUCTS so existing deployments keep their selection', () => {
    expect(configuredProducts({ ROXYAPI_PRODUCTS: 'numerology' })).toEqual([
      'numerology',
    ]);
  });

  it('prefers the new name when both are set', () => {
    const env = { ROXYAPI_MCP_PRODUCTS: 'tarot', ROXYAPI_PRODUCTS: 'numerology' };
    expect(configuredProducts(env)).toEqual(['tarot']);
  });

  it('falls back to every product when neither is set', () => {
    expect(configuredProducts({})).toEqual(DEFAULT_PRODUCTS);
  });
});

describe('the default tool set given to the model', () => {
  const everything = Object.fromEntries(
    [...CHATBOT_TOOLS, 'post_astrology_astrocartography', 'get_tarot_cards'].map((name) => [
      name,
      { description: name },
    ])
  ) as unknown as ToolSet;

  it('stays at 30 or fewer, below where vendors document selection degrading', () => {
    // Anthropic documents degradation past 30 to 50 tools; sources are in the CHATBOT_TOOLS TSDoc.
    expect(CHATBOT_TOOLS.length).toBeLessThanOrEqual(30);
  });

  it('has no duplicate names', () => {
    expect(new Set(CHATBOT_TOOLS).size).toBe(CHATBOT_TOOLS.length);
  });

  it('gives every connected product at least one tool, so every domain still answers', () => {
    for (const slug of DEFAULT_PRODUCTS) {
      const prefix = slug.replace(/-/g, '_');
      expect(
        CHATBOT_TOOLS.some((tool) => tool.replace(/^(get|post)_/, '').startsWith(`${prefix}_`)),
        `${slug} has no default tool`
      ).toBe(true);
    }
  });

  it('gives the model the curated set and nothing else by default', () => {
    expect(Object.keys(selectTools(everything)).sort()).toEqual([...CHATBOT_TOOLS].sort());
  });

  it('opens up to every connected tool on all, in any case', () => {
    for (const raw of ['all', ' ALL ']) {
      const all = Object.keys(selectTools(everything, raw));
      expect(all).toContain('post_astrology_astrocartography');
      expect(all).toContain('get_tarot_cards');
    }
  });

  it('accepts an explicit list, ignoring blanks', () => {
    expect(Object.keys(selectTools(everything, 'post_tarot_daily, ,get_location_search,')).sort()).toEqual([
      'get_location_search',
      'post_tarot_daily',
    ]);
  });

  it('treats a blank value as unset', () => {
    expect(Object.keys(selectTools(everything, ' , ')).sort()).toEqual([...CHATBOT_TOOLS].sort());
  });

  it('skips a curated name whose product is not connected', () => {
    const tarotOnly = { post_tarot_daily: { description: 'tarot' } } as unknown as ToolSet;
    expect(Object.keys(selectTools(tarotOnly))).toEqual(['post_tarot_daily']);
  });
});

describe('configuredToolSelection', () => {
  it('curates the default products when nothing is configured', () => {
    expect(configuredToolSelection({})).toBeUndefined();
  });

  it('keeps every tool for a deployment that already named its products under the older name', () => {
    expect(configuredToolSelection({ ROXYAPI_PRODUCTS: 'tarot' })).toBe('all');
  });

  it('keeps every tool on products named under the new name', () => {
    expect(configuredToolSelection({ ROXYAPI_MCP_PRODUCTS: 'tarot,location' })).toBe('all');
  });

  it('lets an explicit tool list win over the product rule', () => {
    expect(
      configuredToolSelection({ ROXYAPI_PRODUCTS: 'tarot', ROXYAPI_MCP_TOOLS: 'post_tarot_daily' })
    ).toBe('post_tarot_daily');
  });

  it('treats blank values as unset', () => {
    expect(configuredToolSelection({ ROXYAPI_MCP_TOOLS: ' , ', ROXYAPI_PRODUCTS: ' ' })).toBeUndefined();
  });
});
