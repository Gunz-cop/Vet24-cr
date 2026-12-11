import { revisar } from "../../scripts/laboratorio/adquisicion/revision.ts";
import type { Decision } from "../../scripts/laboratorio/adquisicion/contratos.ts";
import { normalizeSearch } from "../../src/laboratorio/directorio/filter.ts";
import { profilePath, sourceLabels, statuses, type Branch } from "../../src/laboratorio/fichas/model.ts";
import { decisionLabels, freshnessLabels, proposalTypes, type EditorialProposal, type HistoryItem, type LocalReview, type PanelData } from "./model.ts";
import { evaluateSchedule, evaluationDay, organizationFields, previewFields, previewFor, type PreviewField } from "./preview.ts";

const byId = <T extends Node = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", css = "") {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (css) element.className = css;
  return element;
}
function append(parent: Node, ...children: (Node | string)[]) {
  for (const child of children) parent.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
}
function badge(text: string, css = "") { return node("span", text, `badge ${css}`); }
function button(text: string, action: () => void, css = "quiet") {
  const element = node("button", text, css);
  element.type = "button";
  element.addEventListener("click", action);
  return element;
}
function date(text: string) {
  const time = node("time", text);
  time.dateTime = text;
  return time;
}
const data: PanelData = JSON.parse(byId<HTMLTemplateElement>("panel-data").content.textContent ?? "");
const proposals = data.proposals;
const rawProposals = proposals.map((item) => item.proposal);
const lookup = new Map(proposals.map((item) => [item.proposal.id, item]));
const key = `vet24.editorial.v1:${data.meta.fecha}:${data.meta.politica}`;
const freshState = (): LocalReview => ({ history: [], notes: {}, options: {} });

function loadReview(): LocalReview | undefined {
  try {
    const saved = localStorage.getItem(key);
    if (!saved) return freshState();
    const value: LocalReview = JSON.parse(saved);
    if (!Array.isArray(value.history) || !value.notes || !value.options) return freshState();
    return value;
  } catch {
    return undefined;
  }
}
const initialReview = loadReview();
let review = initialReview ?? freshState();
let inMemory = initialReview === undefined;
const notice = byId("notice");
function updateReview(change: (value: LocalReview) => void) {
  review = (!inMemory && loadReview()) || review;
  change(review);
  if (!inMemory) {
    try { localStorage.setItem(key, JSON.stringify(review)); }
    catch { inMemory = true; }
  }
}
function report(text: string) {
  notice.textContent = `${text}${inMemory ? " El navegador conserva los cambios solo hasta cerrar o recargar la página." : ""}`.trim();
}
if (inMemory) report("");

function effectiveHistory(): Map<string, HistoryItem> {
  return new Map(review.history.map((item) => [item.propuesta, item]));
}
function decisionStatus(item: EditorialProposal) { return effectiveHistory().get(item.proposal.id)?.decision ?? "pendiente"; }
const detail = byId("detail");
const inbox = byId("inbox");
const query = byId<HTMLInputElement>("query");
const filterIds = ["priority", "state", "organization", "province", "type"];
const [priority, state, organization, province, type] = filterIds.map((id) => byId<HTMLSelectElement>(id));
const freshFilter = byId<HTMLSelectElement>("freshness-filter");
const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-view]"));
const searchIndex = new Map(proposals.map((item) => [item.proposal.id, normalizeSearch([
  item.name, item.title, item.proposal.id, item.proposal.motivo, proposalTypes[item.proposal.tipo],
  ...item.provinces, ...item.proposal.procedencia.flatMap((source) => [source.fuente, sourceLabels[source.tipoFuente], source.tipoFuente, source.evidencia]),
].join(" "))]));

let selected: EditorialProposal | undefined;
let view = "inbox";
let mobileDetail = false;
let activePreview = false;
const mobile = matchMedia("(max-width: 760px)");

function matching() {
  const terms = normalizeSearch(query.value).split(/\s+/).filter(Boolean);
  return proposals.filter((item) => {
    const p = item.proposal;
    return (!priority.value || priority.value === p.prioridad)
      && (!state.value || state.value === decisionStatus(item))
      && (!organization.value || item.organizations.includes(organization.value))
      && (!province.value || item.provinces.includes(province.value))
      && (!type.value || type.value === p.tipo)
      && terms.every((term) => searchIndex.get(p.id)?.includes(term));
  });
}

function openProposal(item: EditorialProposal) {
  selected = item;
  mobileDetail = true;
  activePreview = false;
  renderInbox();
  if (mobile.matches) byId("back").scrollIntoView({ block: "start" });
  byId("proposal-title").focus({ preventScroll: mobile.matches });
}

function proposalRow(item: EditorialProposal) {
  const row = node("li");
  const control = button("", () => openProposal(item), "proposal-link");
  control.setAttribute("aria-current", String(item === selected));
  const main = node("span", "", "row-main");
  append(main, node("strong", item.title), badge(item.proposal.prioridad === "alta" ? "Alta" : item.proposal.prioridad === "media" ? "Media" : "Baja", item.proposal.prioridad));
  const name = node("span", item.name, "row-name");
  const footer = node("span", "", "row-footer");
  append(footer, node("span", proposalTypes[item.proposal.tipo]), node("span", decisionLabels[decisionStatus(item)]));
  append(control, main, name, footer);
  append(row, control);
  return row;
}

function renderInbox(keepSelected = false) {
  const results = matching();
  const enabled = [priority, state, organization, province, type].filter((filter) => filter.value).length;
  byId("filters-title").textContent = enabled ? `Filtros (${enabled})` : "Filtros";
  if (!keepSelected && (!selected || !results.includes(selected))) selected = results[0];
  if (!selected) mobileDetail = false;
  inbox.classList.toggle("mobile-detail", mobileDetail);
  const list = byId("proposals");
  list.replaceChildren(...results.map(proposalRow));
  if (!results.length) append(list, node("li", "No hay propuestas con estos filtros.", "empty"));
  byId("match-count").textContent = `${results.length} de ${proposals.length} propuestas`;
  renderDetail();
}

function renderComparison(item: EditorialProposal) {
  const { proposal: p } = item;
  const wrap = node("div", "", "comparison");
  const current = node("div", "", "compare-current");
  append(current, node("h3", "Información actual"), node("p", item.current ?? (item.field ? "Sin dato en el catálogo" : "Sin valor de campo asociado")));
  if (p.actual) {
    append(current, badge(statuses[p.actual.estado].label));
    if (p.actual.fuente) append(current, node("p", p.actual.fuente, "muted source-line"));
    if (p.actual.fecha) append(current, date(p.actual.fecha));
  }
  const proposed = node("div", "", "compare-proposed");
  append(proposed, node("h3", p.tipo === "contradiccion" ? "Versiones en conflicto" : "Información propuesta"));
  if (p.tipo === "contradiccion") append(proposed, node("p", `${item.options.length} alternativas documentadas`));
  else if (p.tipo === "nueva-organizacion" || p.tipo === "nueva-sucursal") {
    const values = [p.detalle?.nombre, p.detalle?.sucursal, p.detalle?.canton, p.detalle?.provincia];
    append(proposed, node("p", values.filter(Boolean).join(" · ")), badge("Por verificar", "alta"));
  } else append(proposed, node("p", item.suggested ?? "Revisión de la ficha requerida"));
  if (p.propuesto) append(proposed, badge(statuses[p.propuesto.estado].label));
  append(wrap, current, proposed);
  return wrap;
}

function renderOptions(item: EditorialProposal) {
  const { proposal: p } = item;
  const options = node("fieldset", "", "options");
  append(options, node("legend", p.tipo === "contradiccion" ? "Seleccionar alternativa" : "Opciones documentadas"));
  const editable = p.tipo === "contradiccion";
  p.opciones.forEach((option, i) => {
    const row = node(editable ? "label" : "div", "", "option");
    if (editable) {
      const radio = node("input");
      radio.type = "radio";
      radio.name = "alternative";
      radio.value = String(i);
      radio.checked = review.options[p.id] === i;
      radio.addEventListener("change", () => {
        updateReview((value) => { value.options[p.id] = i; });
        report("");
        byId("decision-error").textContent = "";
      });
      append(row, radio);
    }
    const text = node("span");
    append(text, node("strong", item.options[i]));
    const references = p.procedencia.flatMap((source, index) => option.procedencia.includes(source.observacion) ? [index + 1] : []);
    const capacity = option.confirmable ? "Fuente con capacidad de confirmar" : "Requiere verificación";
    append(text, node("small", `${capacity} · ${option.origenes} origen(es) · Evidencia ${references.join(", ")}`, "muted"));
    append(row, text);
    append(options, row);
  });
  return options;
}

function renderEvidence(item: EditorialProposal) {
  const accordion = node("details", "", "evidence");
  append(accordion, node("summary", `Fuentes y evidencias (${item.proposal.procedencia.length})`));
  const list = node("ol", "", "records");
  for (const source of item.proposal.procedencia) {
    const row = node("li");
    append(row, node("strong", `${sourceLabels[source.tipoFuente]} · ${source.fuente}`), node("blockquote", source.evidencia));
    const dates = node("p", "", "muted");
    append(dates, "Observación ", date(source.observadoEn), " · Adquisición ", date(source.adquiridoEn));
    append(row, dates, node("p", `${source.archivo} · ${source.regla}`, "muted"));
    append(list, row);
  }
  append(accordion, list);
  if (!item.proposal.procedencia.length) append(accordion, node("p", "Sin evidencia nueva. Consulta la cola de vigencia del catálogo.", "muted"));
  return accordion;
}

function candidateDecision(item: EditorialProposal, decision: Decision["decision"]): Decision {
  const p = item.proposal;
  const option = review.options[p.id];
  const note = review.notes[p.id]?.trim();
  return {
    propuesta: p.id, decision,
    ...(decision === "aceptar" && p.tipo === "contradiccion" && option !== undefined ? { opcion: option } : {}),
    ...(note ? { nota: note } : {}),
  };
}

function validate(item: EditorialProposal, decision: Decision) {
  if (!revisar([item.proposal], [decision]).errores.length) return true;
  byId("decision-error").textContent = "Selecciona una alternativa para simular la aceptación.";
  detail.querySelector<HTMLInputElement>("input[name=alternative]")?.focus();
  return false;
}

function record(item: EditorialProposal, decision: Decision["decision"]) {
  const change = candidateDecision(item, decision);
  if (!validate(item, change)) return;
  updateReview((value) => value.history.push({ ...change, fecha: new Date().toISOString() }));
  renderInbox(true);
  renderHistory();
  byId("proposal-title").focus();
  report(`${decisionLabels[decision]} en la simulación. Decisión registrada en el historial.`);
}

function renderPreviewFields(fields: PreviewField[]) {
  const list = node("dl", "", "preview-fields");
  for (const field of fields) {
    const term = node("dt", field.label);
    const value = node("dd");
    append(value, badge(field.status));
    if (field.expiredLabel) append(value, " ", badge(field.expiredLabel, "alta"));
    if (field.value) append(value, node("p", field.value, "preview-value"));
    const source = field.source;
    if (source) {
      const evidence = node("div", "", "preview-evidence muted");
      const observed = node("p");
      append(observed, sourceLabels[source.kind], " · Observación ", date(source.date));
      append(evidence, observed);
      if (source.acquired) {
        const acquired = node("p");
        append(acquired, "Adquisición ", date(source.acquired));
        append(evidence, acquired);
      }
      if (source.validUntil) {
        const expiry = node("p");
        append(expiry, field.calendar ? "Vigente hasta el " : "Plazo de vigencia hasta el ", date(source.validUntil));
        append(evidence, expiry);
      } else {
        append(evidence, node("p", "Sin plazo de vigencia registrado"));
      }
      if (source.reference) append(evidence, node("p", `Observación de origen · ${source.reference}`));
      append(value, evidence);
    }
    append(list, term, value);
  }
  return list;
}

function scheduleControls(item: EditorialProposal, branches: readonly Branch[]) {
  const controls = node("fieldset", "", "preview-schedule");
  append(controls, node("legend", "Consultar horario en una fecha"));
  const picker = node("div", "", "preview-schedule-inputs");
  const day = node("input");
  day.type = "date";
  day.id = "preview-day";
  day.min = data.meta.fecha;
  day.value = evaluationDay(item, data.meta.fecha);
  const time = node("input");
  time.type = "time";
  time.id = "preview-time";
  time.value = "12:00";
  for (const [label, input] of [["Fecha de evaluación", day], ["Hora de evaluación", time]] as const) {
    const field = node("label", label);
    field.htmlFor = input.id;
    append(field, input);
    append(picker, field);
  }
  const result = node("div", "", "preview-schedule-result");
  result.setAttribute("role", "status");
  function update() {
    if (!day.value || !time.value || !day.validity.valid || !time.validity.valid) {
      result.textContent = `Elige una fecha a partir del ${data.meta.fecha} y una hora válida.`;
      return;
    }
    result.replaceChildren(...branches.map((branch) => {
      const { state, label } = evaluateSchedule(branch, day.value, time.value);
      const line = node("p");
      if (branches.length > 1) append(line, node("strong", branch.name), " ");
      append(line, badge(label, state === "closure" || state === "pending" ? "alta" : "category"));
      return line;
    }));
  }
  day.addEventListener("input", update);
  time.addEventListener("input", update);
  append(controls, picker, node("p", "Hora de Costa Rica. Los cambios de calendario se aplican al horario registrado.", "muted"), result);
  update();
  return controls;
}


function renderPreview(item: EditorialProposal, title: HTMLElement, intro: HTMLElement) {
  const draft = decisionStatus(item) === "pendiente" || decisionStatus(item) === "aceptar"
    ? candidateDecision(item, "aceptar") : undefined;
  const decisions = [...effectiveHistory().values()];
  const output = previewFor(data, item, decisions, draft);
  const heading = node("h3", "Vista previa de la ficha");
  heading.id = "preview-title";
  heading.tabIndex = -1;
  append(intro, button("← Volver a la propuesta", () => {
    activePreview = false;
    renderDetail();
    byId("preview-button").focus();
  }), heading);
  append(intro, node("p", draft ? "Proyección simulada si se acepta esta propuesta junto con las decisiones vigentes." : "Ficha según las decisiones vigentes de la simulación.", "muted"));
  if (output.issue) append(intro, node("p", output.issue.motivo, "callout"));
  if (draft && !output.applied && !output.issue) append(intro, node("p", "La propuesta no genera cambios representables en la ficha.", "callout"));
  if (!output.profile || !output.branches?.length) {
    append(intro, node("p", "No se generó una ficha para esta propuesta."));
    detail.replaceChildren(title, intro);
    return;
  }
  const profile = output.profile;
  append(intro, node("h4", profile.name));
  const orgFields = organizationFields(profile, data.meta.fecha);
  if (orgFields.length) {
    const org = node("section", "", "preview-branch");
    append(org, node("h5", "Datos de la organización"), renderPreviewFields(orgFields));
    append(intro, org);
  }
  append(intro, scheduleControls(item, output.branches));
  for (const branch of output.branches) {
    const section = node("section", "", "preview-branch");
    append(section, node("h4", branch.name));
    const originalProfile = data.profiles.find((candidate) => candidate.id === profile.id);
    const originalBranch = originalProfile?.branches.find((candidate) => candidate.id === branch.id);
    if (originalProfile && originalBranch) {
      const link = node("a", "Abrir ficha experimental actual");
      link.href = profilePath(originalProfile, originalBranch);
      append(section, link);
    }
    for (const { title: label, fields } of previewFields(branch, data.meta.fecha)) {
      const group = node("section", "", "preview-group");
      append(group, node("h5", label));
      append(group, fields.length ? renderPreviewFields(fields) : node("p", "Sin canales registrados.", "muted"));
      append(section, group);
    }
    append(intro, section);
  }
  detail.replaceChildren(title, intro);
}

function renderDetail() {
  if (!selected) {
    detail.replaceChildren(node("p", "Selecciona una propuesta para ver el detalle.", "empty"));
    return;
  }
  const item = selected;
  const p = item.proposal;
  const header = node("header", "", "detail-header");
  const markers = node("div", "", "markers");
  append(markers, badge(proposalTypes[p.tipo], p.tipo === "contradiccion" ? "alta" : "category"),
    badge(decisionLabels[decisionStatus(item)], decisionStatus(item)));
  if (item.needsVerification) append(markers, badge("Requiere verificación", "alta"));
  const title = node("h2", item.title);
  title.id = "proposal-title";
  title.tabIndex = -1;
  append(header, markers, title, node("p", [item.name, ...item.provinces].join(" · "), "muted"));
  const content = node("div", "", "detail-content");
  if (activePreview) { renderPreview(item, header, content); return; }
  append(content, renderComparison(item));
  const rationale = node("section", "", "rationale");
  append(rationale, node("h3", "Motivo de la propuesta"), node("p", p.motivo));
  append(content, rationale);
  if (p.opciones.length) append(content, renderOptions(item));
  append(content, renderEvidence(item));

  const editor = node("section", "", "editor");
  const noteLabel = node("label", "Nota editorial");
  const note = node("textarea");
  note.id = "note";
  noteLabel.htmlFor = note.id;
  note.rows = 3;
  note.maxLength = 2000;
  note.placeholder = "Anota qué comprobaste o qué falta verificar";
  note.value = review.notes[p.id] ?? "";
  note.addEventListener("input", () => updateReview((value) => { value.notes[p.id] = note.value; }));
  const preview = button("Vista previa de la ficha", () => {
    if (["pendiente", "aceptar"].includes(decisionStatus(item)) && !validate(item, candidateDecision(item, "aceptar"))) return;
    activePreview = true;
    renderDetail();
    byId("preview-title").focus();
  });
  preview.id = "preview-button";
  const actions = node("div", "", "actions");
  append(actions, button("Aceptar", () => record(item, "aceptar"), "primary"), button("Rechazar", () => record(item, "rechazar")), button("Aplazar", () => record(item, "aplazar")));
  const error = node("p", "", "error");
  error.id = "decision-error";
  error.setAttribute("role", "alert");
  append(editor, noteLabel, note, node("p", "La nota se guarda en este navegador. Cada decisión conserva su propia copia.", "muted"), error, actions, preview);
  append(content, editor);
  detail.replaceChildren(header, content);
}

function renderFreshness() {
  const queue = data.freshness.filter((entry) => !freshFilter.value || entry.estado === freshFilter.value);
  byId("freshness-count").textContent = `${queue.length} campos`;
  const rows = queue.map((entry) => {
    const row = node("li", "", "queue-row");
    const fields = node("div");
    append(fields, node("strong", entry.label), node("p", entry.name));
    const dates = node("div");
    append(dates, badge(freshnessLabels[entry.estado], entry.estado === "vigente" ? "" : "alta"));
    const last = node("p", "", "muted");
    append(last, "Última confirmación ", entry.ultimaConfirmacion ? date(entry.ultimaConfirmacion) : "sin registro");
    if (entry.edadDias !== null) append(last, ` · ${entry.edadDias} días`);
    append(dates, last, node("p", `Revisar cada ${entry.limiteDias} días`, "muted"));
    const related = proposals.find((item) => item.proposal.entidad === entry.entidad && item.proposal.campo === entry.campo)
      ?? proposals.find((item) => item.proposal.entidad === entry.entidad && item.proposal.tipo === "informacion-desactualizada"
        && Array.isArray(item.proposal.detalle?.campos) && item.proposal.detalle.campos.includes(entry.campo));
    append(row, fields, dates);
    if (related) append(row, button("Ver propuesta", () => jumpTo(related)));
    return row;
  });
  byId("freshness-list").replaceChildren(...(rows.length ? rows : [node("li", "No hay campos en este estado.")]));
}

function renderHistory() {
  byId("history-count").textContent = String(review.history.length);
  byId<HTMLButtonElement>("export").disabled = !review.history.length;
  const entries = [...review.history].reverse().map((event) => {
    const row = node("li", "", "history-row");
    const item = lookup.get(event.propuesta);
    if (item) append(row, button(`${item.title} · ${item.name}`, () => jumpTo(item), "history-link"));
    const time = date(event.fecha);
    time.textContent = Intl.DateTimeFormat("es-CR", {
      dateStyle: "medium", timeStyle: "short", timeZone: "America/Costa_Rica",
    }).format(new Date(event.fecha));
    const meta = node("p", "", "record-meta");
    append(meta, badge(decisionLabels[event.decision], event.decision), time);
    append(row, meta);
    if (event.opcion !== undefined && item) append(row, node("p", `Alternativa elegida · ${item.options[event.opcion]}`));
    if (event.nota) append(row, node("p", event.nota, "saved-note"));
    return row;
  });
  byId("history-list").replaceChildren(...(entries.length ? entries : [node("li", "Todavía no hay decisiones simuladas.")]));
}

function resetFilters() {
  query.value = "";
  for (const filter of [priority, state, organization, province, type]) filter.value = "";
}

function showView(next: string, focus = true) {
  view = next;
  for (const tab of tabs) {
    const current = tab.dataset.view === view;
    byId(tab.dataset.view!).hidden = !current;
    if (current) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  if (view === "freshness") renderFreshness();
  if (view === "history") renderHistory();
  if (focus) byId(`${view}-title`).focus();
}

function jumpTo(item: EditorialProposal) {
  resetFilters();
  showView("inbox", false);
  openProposal(item);
}

function filterChanged() {
  mobileDetail = false;
  activePreview = false;
  renderInbox();
}
query.addEventListener("input", filterChanged);
for (const id of filterIds) byId(id).addEventListener("change", filterChanged);
byId("clear").addEventListener("click", () => { resetFilters(); filterChanged(); query.focus(); });
freshFilter.addEventListener("change", renderFreshness);
for (const tab of tabs) tab.addEventListener("click", () => {
  if (tab.dataset.view === "inbox") { mobileDetail = false; renderInbox(); }
  showView(tab.dataset.view!);
});
byId("back").addEventListener("click", () => {
  mobileDetail = false;
  renderInbox();
  if (mobile.matches) (inbox.querySelector<HTMLElement>(".proposal-link[aria-current=true]") ?? byId("inbox-title")).focus();
});
for (const metric of document.querySelectorAll<HTMLButtonElement>("[data-metric]")) {
  metric.addEventListener("click", () => {
    if (metric.dataset.metric === "all" || metric.dataset.metric === "high") {
      resetFilters();
      if (metric.dataset.metric === "high") priority.value = "alta";
      filterChanged();
      showView("inbox");
    } else {
      freshFilter.value = metric.dataset.metric === "stale" ? "desactualizada" : "sin-verificar";
      showView("freshness");
    }
  });
}
byId("export").addEventListener("click", () => {
  const decisions = [...effectiveHistory().values()].map(({ fecha, ...decision }) => decision);
  const payload = { simulacion: true, origen: data.meta, decisiones: decisions, historial: review.history };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2) + "\n"], { type: "application/json" }));
  const link = node("a");
  link.href = url;
  link.download = "vet24cr-decisiones-simuladas.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

const theme = byId("theme");
const systemTheme = matchMedia("(prefers-color-scheme: dark)");
let explicitTheme: string | null = null;
try { explicitTheme = localStorage.getItem("vet24.editorial.theme"); } catch { /* Usa la preferencia del sistema. */ }
function syncTheme() {
  const dark = explicitTheme ? explicitTheme === "dark" : systemTheme.matches;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  theme.setAttribute("aria-pressed", String(dark));
}
theme.addEventListener("click", () => {
  explicitTheme = theme.getAttribute("aria-pressed") === "true" ? "light" : "dark";
  syncTheme();
  try { localStorage.setItem("vet24.editorial.theme", explicitTheme); } catch { /* Mantiene el tema de la sesión. */ }
});
systemTheme.addEventListener("change", syncTheme);
syncTheme();

window.addEventListener("storage", (event) => {
  if (event.key !== key || inMemory) return;
  review = loadReview() ?? review;
  renderHistory();
  if (!detail.contains(document.activeElement)) renderInbox();
});

renderInbox();
renderHistory();
