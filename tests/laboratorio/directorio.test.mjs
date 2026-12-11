import assert from "node:assert/strict";
import { test } from "node:test";
import { directoryLocations, toDirectoryEntries } from "../../src/laboratorio/directorio/catalog.ts";
import { filterBranches } from "../../src/laboratorio/directorio/filter.ts";
import { getExperimentalProfiles } from "../../src/laboratorio/directorio/provider.ts";
import { displayMode, hoursState, registeredHoursState } from "../../src/laboratorio/fichas/schedule.ts";

const profiles = getExperimentalProfiles();
const entries = toDirectoryEntries(profiles);
const branch = (slug, index = 0) => profiles.find((profile) => profile.slug === slug).branches[index];
const emptyFilters = { query: "", province: "", canton: "", mode: "", services: [] };

test("el catálogo tiene 21 organizaciones, 30 URLs de sucursales distintas y siete provincias confirmadas", () => {
  assert.equal(profiles.length, 21);
  assert.equal(entries.length, 30);
  assert.equal(new Set(entries.map((entry) => entry.href)).size, 30);
  assert.deepEqual(directoryLocations(entries).map(({ province }) => province),
    ["Alajuela", "Cartago", "Guanacaste", "Heredia", "Limón", "Puntarenas", "San José"]);
  assert.ok(profiles.some(({ branches }) => new Set(branches.map((branch) => branch.location.value?.province)).size > 1));
  assert.deepEqual(entries.filter(({ profile }) => profile.slug === "red-prisma").map(({ href }) => href), [
    "/experimental/fichas/red-prisma/", "/experimental/fichas/red-prisma/sur/",
  ]);
});

test("busca por organización y sucursal con y sin tildes y combina criterios sobre la misma sede", () => {
  const candidates = entries.map(({ filters, href }) => ({ ...filters, href }));
  const find = (filters) => filterBranches(candidates, { ...emptyFilters, ...filters }).map(({ href }) => href);
  assert.deepEqual(find({ query: "  Orbita Norte " }), ["/experimental/fichas/guardia-orbita/"]);
  assert.deepEqual(find({ query: "cometa estacion", province: "Heredia", canton: "Heredia/Belén",
    mode: "on-call", services: ["emergency", "exotic"] }), ["/experimental/fichas/red-vet-cometa/estacion/"]);
  assert.deepEqual(find({ query: "cometa", province: "Heredia", mode: "always", services: ["hospitalization"] }), []);
  assert.deepEqual(find({ query: "orbita", services: ["exotic"] }), []);
  assert.deepEqual(find({ query: "faro", province: "Limón" }), []);
  assert.equal(find({ query: "faro", mode: "incomplete" }).length, 1);
});

test("evalúa límites de horario y el día local en Costa Rica con una fecha inyectada", () => {
  const lumen = branch("veterinaria-lumen");
  const state = (iso) => hoursState(lumen, new Date(iso));
  assert.equal(state("2026-12-08T13:59:00Z"), "closed"); // Martes 07:59.
  assert.equal(state("2026-12-08T14:00:00Z"), "open");
  assert.equal(state("2026-12-09T03:59:00Z"), "open"); // Martes 21:59.
  assert.equal(state("2026-12-09T04:00:00Z"), "closed");
  assert.equal(state("2026-12-13T00:10:00Z"), "closed"); // Sábado, después de las 18:00.
  assert.equal(state("2026-12-13T17:00:00Z"), "closed"); // Domingo.
});

test("un turno nocturno puede cruzar domingo y termina al alcanzar su límite", () => {
  const week = ["Cerrado", "Cerrado", "Cerrado", "Cerrado", "Cerrado", "Cerrado", "22:00–02:00"];
  assert.equal(registeredHoursState(week, new Date("2026-12-14T06:00:00Z")), "open");
  assert.equal(registeredHoursState(week, new Date("2026-12-14T08:00:00Z")), "closed");
  assert.equal(registeredHoursState(week, new Date("2026-12-13T23:00:00Z")), "closed");
  assert.equal(registeredHoursState(["08:00–25:00", ...week.slice(1)], new Date("2026-12-14T14:00:00Z")), "pending");
});

test("solo un registro completo confirma 24/7 y los datos históricos conservan su incertidumbre", () => {
  const hospital = branch("hospital-cobalto");
  assert.equal(hoursState(hospital), "always");
  assert.equal(hoursState(branch("guardia-orbita")), "on-call");
  assert.equal(hoursState(branch("veterinaria-ventisca")), "pending");
  assert.equal(hoursState(branch("veterinaria-ventisca", 1)), "unknown");
  assert.equal(hoursState(branch("clinica-faro")), "pending");
  const contradictory = { ...hospital, hours: branch("veterinaria-lumen").hours };
  assert.equal(displayMode(contradictory), "incomplete");
  assert.equal(hoursState(contradictory), "pending");
});
