import { expect } from '@playwright/test';

/** Exercise the shared preview picker through its visible controls. */
export async function openPreviewPicker(page, container = page) {
  await container.getByRole('button', { name: 'Find record…', exact: true }).click();
  const picker = page.locator('.prompt:visible');
  await expect(picker.getByRole('textbox', { name: 'Find preview record', exact: true })).toBeFocused();
  return picker;
}

export async function selectPreviewInput(page, container, label, query = label) {
  const picker = await openPreviewPicker(page, container);
  await picker.getByRole('textbox', { name: 'Find preview record', exact: true }).fill(query);
  await picker.locator('.suggestion-item').filter({ hasText: label }).first().click();
  await expect(picker).toBeHidden();
}
