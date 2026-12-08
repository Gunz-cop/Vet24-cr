import { readFileSync } from "node:fs";
import { checkCredentials, readLabInputs, validateRemoteFiles } from "./guard.mjs";

import { runLab } from "./diagnostics.mjs";

runLab(() => {
  const parseFile = (path) => JSON.parse(readFileSync(path, "utf8"));
  checkCredentials();
  const config = readLabInputs("remote");
  const folder = "dist-laboratorio/server";
  validateRemoteFiles(config, parseFile("wrangler.laboratorio.remoto.json"),
    parseFile(folder + "/wrangler.json"), folder);
  console.log("Ambos archivos de Wrangler coinciden con el inventario autorizado del laboratorio.");
});
