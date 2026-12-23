// One person's morning, start to finish, in a real browser. The tests share a workspace and run in order.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

test.describe.configure({ mode: "serial" });
const problems: string[] = [];
test.beforeEach(({ page }) => { problems.length = 0; page.on("console", (m) => { if (m.type() === "error") problems.push(m.text()); }); page.on("pageerror", (e) => problems.push(e.message)); });
test.afterEach(() => { expect(problems).toEqual([]); });
async function be(page: Page, name: string) { await page.goto("/sign-in"); await page.getByRole("button", { name: new RegExp(name) }).click(); await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible(); }
const tab = (page: Page, name: string) => page.getByRole("tab", { name: new RegExp(`^${name}`) });
const count = async (page: Page, name: string) => Number((await tab(page, name).innerText()).replace(/\D/g, ""));

test("home says what is wrong and what is waiting", async ({ page }) => {
  await be(page, "Avery");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/\d+ problems in your CRM\. \d+ fixes are waiting/);
  const chart = page.getByRole("application"); await chart.focus(); await page.keyboard.press("End");
  await expect(page.locator(".tip")).toContainText("%");
  await page.getByRole("button", { name: "Show table" }).click();
  await expect(page.getByRole("columnheader", { name: "Date" })).toBeVisible();
});

test("chat drafts a goal, and a person creates it", async ({ page }) => {
  await be(page, "Jo");
  await page.getByLabel("Message").fill("Fix the phone numbers"); await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Create goal and check now" }).click();
  await expect(page).toHaveURL(/\/runs\//);
  await expect(page.getByText(/Checked \d+ records and found/).first()).toBeVisible({ timeout: 20_000 });
});

test("an operator can read proposals and cannot decide them", async ({ page }) => {
  await be(page, "Jo"); await page.goto("/review");
  await expect(page.getByText("An approver, admin or owner decides")).toBeVisible();
  const before = await count(page, "All"); await page.keyboard.press("a");
  await expect(page.getByRole("button", { name: /^Approve/ })).toHaveCount(0); expect(await count(page, "All")).toBe(before);
});

test("approve, apply, verify, undo", async ({ page }) => {
  await be(page, "Sam"); await page.goto("/review");
  const all = await count(page, "All"); await tab(page, "Company links").click();
  await page.keyboard.press("a");
  await expect(tab(page, "All")).toContainText(String(all - 1));
  await expect(page.getByText("1 approved change is ready.")).toBeVisible();
  await page.goto("/history"); await expect(page.getByText("No changes yet")).toBeVisible();
  await page.goto("/review"); await page.getByRole("button", { name: "Apply 1 change" }).click();
  await expect(page.getByText(/Writing|Applying/).first()).toBeVisible();
  await page.goto("/history"); await expect(page.getByText("Verified")).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText("Approved by Sam")).toBeVisible();
  await page.getByRole("button", { name: /^Undo/ }).click(); await page.getByLabel("Why?").fill("Wrong company"); await page.getByRole("dialog").getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Undone")).toBeVisible({ timeout: 15_000 });
});

test("reject with a reason, edit a value, and confirm a merge twice", async ({ page }) => {
  await be(page, "Avery"); await page.goto("/review");
  await tab(page, "Email typos").click(); const typos = await count(page, "Email typos");
  await page.keyboard.press("r"); await page.getByLabel(/Why not/).fill("Known address"); await page.keyboard.press("Enter");
  await expect(tab(page, "Email typos")).toContainText(String(typos - 1));
  await page.keyboard.press("e"); await page.locator(".edit input").fill("someone@gmail.com"); await page.getByRole("button", { name: "Save as a new proposal" }).click();
  await expect(page.locator(".open ins")).toHaveText("someone@gmail.com");
  await tab(page, "Duplicates").click(); const twins = await count(page, "Duplicates");
  await page.keyboard.press("a"); expect(await count(page, "Duplicates")).toBe(twins);
  await page.getByRole("button", { name: "Merge permanently" }).click(); await expect(tab(page, "Duplicates")).toContainText(String(twins - 1));
});

test("a batch goes through as one, and stopping agents holds it", async ({ page }) => {
  await be(page, "Avery"); await page.goto("/review"); await tab(page, "Format").click();
  await page.getByRole("button", { name: /^Approve all/ }).click(); await page.getByRole("dialog").getByRole("button", { name: /^Approve \d+/ }).click();
  await expect(tab(page, "Format")).toHaveCount(0);
  await page.getByRole("button", { name: "Stop", exact: true }).click(); await page.getByRole("button", { name: "Stop agents" }).click();
  await expect(page.getByText("Agents are stopped.")).toBeVisible();
  await page.getByRole("button", { name: /^Apply \d+ changes/ }).click();
  await page.waitForTimeout(3000); await page.goto("/history"); await expect(page.locator(".queue > li")).toHaveCount(1);
  await page.getByRole("button", { name: "Start", exact: true }).click(); await page.getByRole("button", { name: "Start agents" }).click();
  await expect.poll(() => page.locator(".queue > li").count(), { timeout: 25_000 }).toBeGreaterThan(50);
});

for (const scheme of ["light", "dark"] as const) test(`every screen passes axe in ${scheme}`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: scheme }); await be(page, "Avery");
  for (const path of ["/", "/review", "/goals", "/history", "/settings", "/problems/deal-no-amount"]) {
    await page.goto(path); await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(violations.map((x) => `${path} ${x.id}: ${x.nodes[0]!.html.slice(0, 160)}`)).toEqual([]);
  }
});
