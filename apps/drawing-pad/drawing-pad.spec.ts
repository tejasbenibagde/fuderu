import { expect, test } from "@playwright/test";

test.describe("Fuderu Studio Drawing Pad", () => {
  test("renders studio shell and canvas", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByText("Fuderu Studio")).toBeVisible();
    await expect(page.getByRole("button", { name: "Brush (B)" })).toBeVisible();
    await expect(page.locator("canvas").first()).toBeVisible();
  });

  test("draws a stroke and enables undo/replay", async ({ page }) => {
    await page.goto("/");

    const canvas = page.locator("canvas").first();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();

    const startX = box!.x + box!.width * 0.3;
    const startY = box!.y + box!.height * 0.4;

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 120, startY + 60, { steps: 10 });
    await page.mouse.up();

    const undoButton = page.getByRole("button", { name: "Undo" });
    await expect(undoButton).toBeEnabled();
    await expect(
      page.getByRole("button", { name: /Replay \(1\)/ }),
    ).toBeVisible();
  });

  test("supports undo-safe transform cancellation", async ({ page }) => {
    await page.goto("/");

    const canvas = page.locator("canvas").first();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();

    await page.mouse.move(box!.x + 80, box!.y + 80);
    await page.mouse.down();
    await page.mouse.move(box!.x + 180, box!.y + 120, { steps: 6 });
    await page.mouse.up();

    await expect(page.getByRole("button", { name: "Undo" })).toBeEnabled();

    await page.getByRole("button", { name: "Transform (T)" }).click();
    await expect(page.getByTestId("transform-bar")).toBeVisible();

    // Pressing Undo cancels the active transform instead of undoing the previous stroke
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("transform-bar")).toBeHidden();
    await expect(
      page.getByText("Cancelled active transform session."),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Undo" })).toBeEnabled();
  });

  test("creates a layer and triggers PNG export", async ({
    page,
    isMobile,
  }) => {
    await page.goto("/");

    if (isMobile) {
      await page.getByRole("button", { name: "Toggle inspector" }).click();
    }

    await page.getByRole("button", { name: "layers" }).click();
    await page.getByRole("button", { name: "Add" }).click();
    await expect(page.getByText("Layers (2)")).toBeVisible();

    if (isMobile) {
      await page.getByRole("button", { name: "Close inspector panel" }).click();
    }

    const downloadPromise = page.waitForEvent("download");
    await page
      .getByRole("button", { name: /Export PNG/i })
      .click()
      .catch(async () => {
        // On narrow mobile viewports the label text is hidden inside the icon button
        await page.locator("header button.bg-blue-600").click();
      });
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.png$/);
  });

  test("adapts inspector drawer on mobile touch viewport", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "Mobile viewport check");
    await page.goto("/");

    const toggle = page.getByRole("button", { name: "Toggle inspector" });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(
      page.getByRole("button", { name: "Close inspector panel" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Close inspector panel" }).click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  });
});
