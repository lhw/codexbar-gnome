// Headless parsing tests for cost. Run: gjs -m test/test-cost.js

import GLib from "gi://GLib";

const ROOT = GLib.get_current_dir();
const { parseCostPayload, formatMoney, formatTokens } = await import(
  GLib.filename_to_uri(GLib.build_filenamev([ROOT, "cost.js"]), null)
);

let failed = 0;
let passed = 0;

function check(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    passed++;
    console.log(`  ok   ${label}`);
  } else {
    failed++;
    console.log(`  FAIL ${label}\n         got:      ${a}\n         expected: ${e}`);
  }
}

console.log("money formatting matches the macOS rows");
check("sub-dollar", formatMoney(0.04), "$0.04");
check("dollars", formatMoney(254.24), "$254.24");
check("zero", formatMoney(0), "$0");
check("whole", formatMoney(2000), "$2000");
check("other currency", formatMoney(12.5, "EUR"), "€12.50");
check("not a number", formatMoney("x"), "-");

console.log("token formatting");
check("thousands", formatTokens(15000), "15K");
check("millions", formatTokens(218000000), "218.0M");
check("billions", formatTokens(1226402124), "1.2B");
check("small", formatTokens(842), "842");
check("zero", formatTokens(0), "0");

console.log("real CLI payload with no usage hides the section");
const [ok, bytes] = GLib.file_get_contents(
  GLib.build_filenamev([ROOT, "fixtures", "cost-all.json"]),
);
const real = parseCostPayload(JSON.parse(new TextDecoder().decode(bytes)));
check("all-zero payload", real, []);

console.log("server payload keeps the period and daily history");
const [, serveBytes] = GLib.file_get_contents(GLib.build_filenamev([ROOT, "fixtures", "cost-serve.json"]));
const [claude, cursor, ...rest] = parseCostPayload(JSON.parse(new TextDecoder().decode(serveBytes)));
check("error rows are skipped", rest, []);
check("period labels come from the server", [claude.periodLabel, cursor.periodLabel], ["Last 30 days", "This month"]);
check("totals", [claude.cost, claude.tokens, claude.todayCost, claude.todayTokens], [10.5, 21000, 3, 3000]);
check("daily history", [claude.daily.length, claude.daily.at(-1)], [7, { date: "2026-12-22", cost: 3, tokens: 6000 }]);

console.log("malformed payloads do not throw");
check("no usable rows", [null, [], { totalCost: 5 }, [null, undefined], [{ provider: "x" }]].map(parseCostPayload),
  [[], [], [], [], []]);
check("bad days are dropped", parseCostPayload([{ provider: "x", totals: { totalCost: 1 }, daily: [null, { date: "today" }] }])[0].daily, []);

console.log("");
console.log(`${passed} passed, ${failed} failed`);
if (failed > 0) imports.system.exit(1);
