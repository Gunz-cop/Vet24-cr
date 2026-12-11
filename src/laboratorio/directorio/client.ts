import { filterBranches, type FilterableBranch } from "./filter";

const form = document.querySelector<HTMLFormElement>("#directory-form")!;
const search = form.querySelector<HTMLInputElement>("[name=q]")!;
const province = selectField("province");
const canton = selectField("canton");
const mode = selectField("mode");
const services = [...form.querySelectorAll<HTMLInputElement>("[name=service]")];
const cantonOptions = [...canton.options].slice(1);
const panel = document.querySelector<HTMLDetailsElement>("#directory-filter-panel")!;
const filterCount = document.querySelector<HTMLElement>("#directory-filter-count")!;
const count = document.querySelector<HTMLElement>("#directory-count")!;
const empty = document.querySelector<HTMLElement>("#directory-empty")!;
const reset = document.querySelector<HTMLButtonElement>("#directory-reset")!;

const entries = [...document.querySelectorAll<HTMLElement>("[data-directory-entry]")].map((element) => {
  const link = element.querySelector<HTMLAnchorElement>(".directory-profile-link")!;
  return {
    ...JSON.parse(element.dataset.directoryEntry!) as FilterableBranch,
    element, link, href: link.getAttribute("href")!,
  };
});

function selectField(name: string) {
  const field = form.elements.namedItem(name);
  if (!(field instanceof HTMLSelectElement)) throw new Error(`Falta el selector ${name}`);
  return field;
}

function syncCantons() {
  const selection = canton.value;
  const options = cantonOptions.filter((option) => !province.value || option.dataset.province === province.value);
  canton.replaceChildren(canton.options[0], ...options);
  canton.value = options.some((option) => option.value === selection) ? selection : "";
}

function readLocation() {
  const params = new URLSearchParams(location.search);
  search.value = params.get("q") ?? "";
  province.value = params.get("province") ?? "";
  mode.value = params.get("mode") ?? "";
  syncCantons();
  canton.value = params.get("canton") ?? "";
  for (const input of services) input.checked = params.getAll("service").includes(input.value);
}

function render() {
  const filters = {
    query: search.value.trim(), province: province.value, canton: canton.value, mode: mode.value,
    services: services.filter((input) => input.checked).map((input) => input.value),
  };
  const visible = new Set(filterBranches(entries, filters));
  const url = new URL(location.href);
  for (const [key, value] of Object.entries({
    q: filters.query, province: filters.province, canton: filters.canton, mode: filters.mode,
  })) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  url.searchParams.delete("service");
  for (const service of filters.services) url.searchParams.append("service", service);
  if (url.search !== location.search) history.replaceState(null, "", url);
  for (const entry of entries) {
    entry.element.hidden = !visible.has(entry);
    entry.link.href = `${entry.href}${url.search}`;
  }

  const total = visible.size;
  const label = total === 1 ? "1 sucursal" : `${total} sucursales`;
  if (count.textContent !== label) count.textContent = label;
  const selected = [filters.province, filters.canton, filters.mode].filter(Boolean).length + filters.services.length;
  filterCount.textContent = selected ? ` (${selected})` : "";
  empty.hidden = total > 0;
  reset.hidden = !selected && !filters.query;
}

if (matchMedia("(min-width: 52rem)").matches) panel.open = true;
readLocation();
render();
form.hidden = false;
form.addEventListener("input", (event) => {
  if (event.target === province) syncCantons();
  render();
});
form.addEventListener("submit", (event) => event.preventDefault());
form.addEventListener("reset", (event) => {
  event.preventDefault();
  search.value = province.value = canton.value = mode.value = "";
  for (const input of services) input.checked = false;
  syncCantons();
  render();
  search.focus();
});
window.addEventListener("popstate", () => {
  readLocation();
  render();
});
