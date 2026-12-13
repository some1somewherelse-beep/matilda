/** Open Settings at the AI section (from any "Add a free AI key" prompt). */
export function openAiSettings() {
  window.dispatchEvent(new CustomEvent('matilda:open-settings', { detail: 'settings-ai' }));
}
