import { describe, expect, it, vi } from "vitest";

import {
  companyNameFromText,
  isDomainDerivedName,
  repairDomainDerivedName,
} from "@/lib/services/company-name";

describe("companyNameFromText", () => {
  it.each([
    // Real rows that were stored under a domain-derived name.
    ["span-group.com", "# SPAN\n\nSPAN is a Transportation company.", "SPAN"],
    ["weaveos.com", "# Weave\n\nWeave is an AI company.", "Weave"],
    [
      "tulip-tech.com",
      "Bespoke Software Development Company UK | TulipTech\n\n# Custom software development",
      "TulipTech",
    ],
    [
      "devdex.co.uk",
      "Dev Dex | Software, AI, Cloud & Microsoft Consultancy\n\n# Build what moves",
      "Dev Dex",
    ],
    [
      "novaristech.com",
      "Novaris Technology | Software, Cloud & AI in Dubai",
      "Novaris Technology",
    ],
    [
      "itb.com.sa",
      "# ITB Company\n\nITB Company is an IT company.",
      "ITB Company",
    ],
    [
      "elysium.uk",
      "Bespoke Software Development Agency, UK | Elysium Ltd",
      "Elysium",
    ],
    [
      "mped.co.uk",
      "Technology Partner for Systems Integration | MPED UK",
      "MPED",
    ],
  ])("names %s from its own text", (domain, text, expected) => {
    expect(companyNameFromText(domain, [text])).toBe(expected);
  });

  it("returns null when nothing in the text matches the domain", () => {
    expect(
      companyNameFromText("digitalsoftware.co", [
        "Innovative Software Technology - Engineering software that moves your business forward",
      ]),
    ).toBeNull();
    expect(
      companyNameFromText("magnoliatech.io", ["Magtech\n\nHome Services"]),
    ).toBeNull();
  });

  it("never takes a slogan or a longer word that only starts like the domain", () => {
    expect(
      companyNameFromText("span.com", ["Spanish Lessons Online | Learn fast"]),
    ).toBeNull();
    expect(companyNameFromText("ab.io", ["AB | Software"])).toBeNull();
  });

  it("prefers an exact spelling over a partial one, whatever the order", () => {
    expect(
      companyNameFromText("weaveos.com", ["Weave", "WeaveOS | Platform"]),
    ).toBe("WeaveOS");
  });
});

describe("isDomainDerivedName", () => {
  it("spots the label brandFromDomain would have produced", () => {
    expect(isDomainDerivedName("Span-group", "span-group.com")).toBe(true);
    expect(isDomainDerivedName("SPAN", "span-group.com")).toBe(false);
    expect(isDomainDerivedName("Span-group", null)).toBe(false);
  });
});

describe("repairDomainDerivedName", () => {
  function fakeSupabase(error: { message: string } | null = null) {
    const calls: Array<{ values: unknown; filters: Array<[string, unknown]> }> =
      [];
    const client = {
      from: vi.fn(() => ({
        update: (values: unknown) => {
          const call = { values, filters: [] as Array<[string, unknown]> };
          calls.push(call);
          const chain = {
            eq: (col: string, val: unknown) => {
              call.filters.push([col, val]);
              return call.filters.length < 2
                ? chain
                : Promise.resolve({ error });
            },
          };
          return chain;
        },
      })),
    };
    return { client: client as never, calls };
  }

  it("saves the real name, guarded on the old one so a user's rename wins", async () => {
    const { client, calls } = fakeSupabase();
    const name = await repairDomainDerivedName(client, {
      id: "org-1",
      name: "Weaveos",
      domain: "weaveos.com",
      description: null,
      enrichment_data: { website: { openGraph: { site_name: "Weave" } } },
    });
    expect(name).toBe("Weave");
    expect(calls).toEqual([
      {
        values: { name: "Weave" },
        filters: [
          ["id", "org-1"],
          ["name", "Weaveos"],
        ],
      },
    ]);
  });

  it("leaves a name somebody chose alone", async () => {
    const { client, calls } = fakeSupabase();
    const name = await repairDomainDerivedName(client, {
      id: "org-1",
      name: "Span Group Ltd",
      domain: "span-group.com",
      description: "# SPAN",
    });
    expect(name).toBe("Span Group Ltd");
    expect(calls).toHaveLength(0);
  });

  it("still searches with the real name when saving it fails", async () => {
    const { client } = fakeSupabase({ message: "denied" });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const name = await repairDomainDerivedName(client, {
      id: "org-1",
      name: "Span-group",
      domain: "span-group.com",
      description: "# SPAN\n\nSPAN is a logistics company.",
    });
    expect(name).toBe("SPAN");
    spy.mockRestore();
  });
});
