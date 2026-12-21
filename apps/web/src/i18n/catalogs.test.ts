// oxlint-disable effecttsgo/node-builtin-import -- synchronous JSON catalog reads keep this static audit test fast.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { nativeLanguageName } from "@t3tools/client-runtime/locales";
import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "./locales";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "../../../..");
const EXPECTED_LOCALES = [
  "en",
  "de",
  "es",
  "fr",
  "ja",
  "ko",
  "nl",
  "pl",
  "pt-BR",
  "ru",
  "sv",
  "zh",
] as const;
const NON_ENGLISH_LOCALES = EXPECTED_LOCALES.filter((locale) => locale !== DEFAULT_LOCALE);
const NON_LATIN_LOCALES = ["ja", "ko", "ru", "zh"] as const;
const SLAVIC_LOCALES = ["pl", "ru"] as const;

type Catalog = Record<string, unknown>;

interface MessageSignature {
  readonly vars: Set<string>;
  readonly pluralVars: Set<string>;
  readonly posVars: Set<string>;
  readonly tags: Set<string>;
  readonly selectKeys: Map<string, Set<string>>;
  readonly invalidPlurals: string[];
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(NodeFS.readFileSync(NodePath.join(REPO_ROOT, relativePath), "utf8")) as T;
}

function inspectMessage(node: unknown, out?: MessageSignature): MessageSignature {
  const sig: MessageSignature = out ?? {
    vars: new Set(),
    pluralVars: new Set(),
    posVars: new Set(),
    tags: new Set(),
    selectKeys: new Map(),
    invalidPlurals: [],
  };
  if (typeof node === "string" || node == null) return sig;
  if (Array.isArray(node)) {
    if (node.length === 1 && typeof node[0] === "string") {
      sig.vars.add(node[0]);
      return sig;
    }
    if (
      node.length === 3 &&
      typeof node[0] === "string" &&
      (node[1] === "plural" || node[1] === "select") &&
      typeof node[2] === "object" &&
      node[2] !== null &&
      !Array.isArray(node[2])
    ) {
      const branches = node[2] as Record<string, unknown>;
      if (!("other" in branches)) {
        sig.invalidPlurals.push(`${node[1]}(${node[0]}) missing "other"`);
      }
      if (node[1] === "plural") {
        sig.pluralVars.add(node[0]);
      } else {
        const existing = sig.selectKeys.get(node[0]) ?? new Set<string>();
        for (const branchKey of Object.keys(branches)) existing.add(branchKey);
        sig.selectKeys.set(node[0], existing);
      }
      for (const branchVal of Object.values(branches)) inspectMessage(branchVal, sig);
      return sig;
    }
    for (const item of node) inspectMessage(item, sig);
    return sig;
  }
  if (typeof node === "object") {
    const obj = node as Record<string, unknown>;
    if ("v" in obj && "i" in obj && typeof obj.i === "number" && typeof obj.v === "string") {
      sig.posVars.add(`${obj.v}:${obj.i}`);
      return sig;
    }
    if (
      obj.t === "Plural" &&
      typeof obj.i === "number" &&
      typeof obj.d === "object" &&
      obj.d !== null
    ) {
      sig.tags.add(`Plural:${obj.i}`);
      const data = obj.d as { b?: Record<string, unknown> };
      if (!data.b || !("other" in data.b)) {
        sig.invalidPlurals.push(`Plural:${obj.i} missing "other"`);
      } else {
        for (const branchVal of Object.values(data.b)) inspectMessage(branchVal, sig);
      }
      return sig;
    }
    if ("t" in obj && "i" in obj && typeof obj.t === "string" && typeof obj.i === "number") {
      sig.tags.add(`${obj.t}:${obj.i}`);
      if ("c" in obj) inspectMessage(obj.c, sig);
      return sig;
    }
    for (const val of Object.values(obj)) inspectMessage(val, sig);
  }
  return sig;
}

// Proper nouns, technical acronyms, and pure variable templates that legitimately stay identical
// to English even in non-Latin scripts (ja, ko, ru, zh).
const UNIVERSAL_NON_TRANSLATABLE_ENGLISH = new Set([
  "Core",
  "Pulse",
  "T3 Connect",
  "Tailscale HTTPS",
  "Linux/WSL",
  "URL",
  "PR",
  "CPU",
  "PID",
]);

function isPureVariableOrSymbolTemplate(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  return value.every((part) => {
    if (typeof part !== "string") return true;
    return !/[A-Za-z]/.test(part);
  });
}

describe("i18n catalogs across all 12 locales", () => {
  it("registers all 12 locales consistently across web, desktop, mobile, and native names", () => {
    expect([...SUPPORTED_LOCALES].toSorted()).toEqual([...EXPECTED_LOCALES].toSorted());

    for (const locale of EXPECTED_LOCALES) {
      expect(nativeLanguageName(locale)).not.toBe(locale);
    }
    expect(nativeLanguageName("nl")).toBe("Nederlands");

    for (const app of ["apps/web", "apps/desktop", "apps/mobile"] as const) {
      const config = readJson<{ defaultLocale: string; locales: string[] }>(
        `${app}/gt.config.json`,
      );
      expect(config.defaultLocale).toBe("en");
      expect([config.defaultLocale, ...config.locales].toSorted()).toEqual(
        [...EXPECTED_LOCALES].toSorted(),
      );
    }
  });

  it("keeps exact key parity and valid placeholder/tag/plural structure across all apps and locales", () => {
    for (const app of ["apps/web", "apps/desktop", "apps/mobile"] as const) {
      const en = readJson<Catalog>(`${app}/src/i18n/translations/en.json`);
      const enKeys = Object.keys(en);
      const sortedEnKeys = enKeys.toSorted();

      for (const locale of NON_ENGLISH_LOCALES) {
        const catalog = readJson<Catalog>(`${app}/src/i18n/translations/${locale}.json`);
        expect(Object.keys(catalog).toSorted(), `${app}/${locale} key parity`).toEqual(
          sortedEnKeys,
        );

        const errors: string[] = [];
        for (const key of enKeys) {
          const enSig = inspectMessage(en[key]);
          const trSig = inspectMessage(catalog[key]);

          if (trSig.invalidPlurals.length > 0) {
            errors.push(`${key}: ${trSig.invalidPlurals.join(", ")}`);
          }

          // Every variable referenced in the translation must exist in the English message.
          const allowedVars = new Set([...enSig.vars, ...enSig.pluralVars]);
          for (const v of trSig.vars) {
            if (!allowedVars.has(v)) errors.push(`${key}: unknown var "${v}"`);
          }
          for (const pv of trSig.pluralVars) {
            if (!allowedVars.has(pv)) errors.push(`${key}: unknown plural var "${pv}"`);
          }
          // Every non-plural variable from English must still be referenced in the translation.
          const usedVars = new Set([...trSig.vars, ...trSig.pluralVars]);
          for (const v of enSig.vars) {
            if (!usedVars.has(v)) errors.push(`${key}: dropped var "${v}"`);
          }

          // Positional placeholders and JSX tags must match English exactly.
          for (const pv of enSig.posVars) {
            if (!trSig.posVars.has(pv)) errors.push(`${key}: missing placeholder ${pv}`);
          }
          for (const pv of trSig.posVars) {
            if (!enSig.posVars.has(pv)) errors.push(`${key}: unknown placeholder ${pv}`);
          }
          for (const tag of enSig.tags) {
            if (!trSig.tags.has(tag)) errors.push(`${key}: missing tag ${tag}`);
          }
          for (const tag of trSig.tags) {
            if (!enSig.tags.has(tag)) errors.push(`${key}: unknown tag ${tag}`);
          }

          for (const [selectVar, enBranches] of enSig.selectKeys) {
            const trBranches = trSig.selectKeys.get(selectVar);
            if (!trBranches) {
              errors.push(`${key}: missing select(${selectVar})`);
              continue;
            }
            for (const branchKey of enBranches) {
              if (!trBranches.has(branchKey)) {
                errors.push(`${key}: select(${selectVar}) missing branch "${branchKey}"`);
              }
            }
          }
        }
        expect(errors, `${app}/${locale} structural errors`).toEqual([]);
      }
    }
  });

  it("has no untranslated English seed strings in web and desktop catalogs", () => {
    for (const app of ["apps/web", "apps/desktop"] as const) {
      const en = readJson<Catalog>(`${app}/src/i18n/translations/en.json`);
      const nonLatinCatalogs = NON_LATIN_LOCALES.map((locale) =>
        readJson<Catalog>(`${app}/src/i18n/translations/${locale}.json`),
      );

      const untranslatedSeeds: Array<{ key: string; value: unknown }> = [];
      for (const [key, enVal] of Object.entries(en)) {
        if (typeof enVal === "string" && UNIVERSAL_NON_TRANSLATABLE_ENGLISH.has(enVal)) continue;
        if (isPureVariableOrSymbolTemplate(enVal)) continue;
        const encoded = JSON.stringify(enVal);
        if (nonLatinCatalogs.every((catalog) => JSON.stringify(catalog[key]) === encoded)) {
          untranslatedSeeds.push({ key, value: enVal });
        }
      }
      expect(untranslatedSeeds, `${app} untranslated English seed keys`).toEqual([]);
    }
  });

  it("translates custom dashboard strings and Slavic plural branches across all 11 non-English locales", () => {
    const webEn = readJson<Catalog>("apps/web/src/i18n/translations/en.json");
    const findKey = (english: string) => {
      const match = Object.entries(webEn).find(([, value]) => value === english)?.[0];
      expect(match, `missing English key for "${english}"`).toBeDefined();
      return match!;
    };

    // Representative custom dashboard + Brain/Core keys that must never stay English in any locale.
    const requiredDashboardStrings = [
      "Overview",
      "Quota pacing",
      "Burn now",
      "Headroom",
      "On pace",
      "Session tight",
      "Conserve",
      "Needs decision",
      "Back from snooze",
      "Ready to review",
      "Group suggestions",
      "Snooze projects",
      "Active runs",
      "Restore now",
      "Invalid Core session file.",
      "Open Core session file",
      "Goal",
      "Progress",
      "Your action",
      "All caught up",
      "Review quiet threads",
    ];
    const requiredKeys = requiredDashboardStrings.map((text) => ({ text, key: findKey(text) }));

    // Dashboard plural keys that must carry full Slavic plural branches (one, few, many, other).
    const dashboardPluralKeys = [
      "46eb70bb834d3134",
      "83059c62347925fa",
      "0c4c1463722bf38b",
      "eb61a3b5f74c6a29",
      "1a3cc706290a897b",
      "4bcb32d7f4baeba5",
      "0d3f64181c366f27",
      "e27144b6f0ba02bc",
    ];

    for (const locale of NON_ENGLISH_LOCALES) {
      const catalog = readJson<Catalog>(`apps/web/src/i18n/translations/${locale}.json`);
      for (const { text, key } of requiredKeys) {
        expect(catalog[key], `${locale} must translate "${text}" (${key})`).not.toBe(text);
      }

      if ((SLAVIC_LOCALES as readonly string[]).includes(locale)) {
        for (const key of dashboardPluralKeys) {
          const entry = catalog[key];
          expect(entry, `${locale} missing plural key ${key}`).toBeDefined();
          const serialized = JSON.stringify(entry);
          for (const branch of ['"one":', '"few":', '"many":', '"other":']) {
            expect(serialized, `${locale} ${key} missing plural branch ${branch}`).toContain(
              branch,
            );
          }
        }
      }
    }
  });

  it("provides full Dutch (nl) translation coverage across web, desktop, and mobile", () => {
    for (const app of ["apps/web", "apps/desktop", "apps/mobile"] as const) {
      const en = readJson<Catalog>(`${app}/src/i18n/translations/en.json`);
      const nl = readJson<Catalog>(`${app}/src/i18n/translations/nl.json`);
      const keys = Object.keys(en);
      const translatedCount = keys.filter(
        (key) => JSON.stringify(en[key]) !== JSON.stringify(nl[key]),
      ).length;
      const ratio = translatedCount / keys.length;
      expect(ratio, `${app}/nl.json translation coverage`).toBeGreaterThanOrEqual(0.94);
    }
  });
});
