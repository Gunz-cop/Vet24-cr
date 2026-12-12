// Indicador de build del laboratorio. Lo inyecta `define` en astro.config.mjs al compilar para el laboratorio.
//
// No se usa `import.meta.env?.X`: un `import.meta.env` sin acceso directo con punto hace que
// Astro incruste en el bundle del servidor toda variable de entorno del proceso de build cuyo
// nombre aparezca como subcadena en el módulo (env/vite-plugin-import-meta-env.js). Con este
// identificador global no se incrusta nada: en producción y en las pruebas de Node no está
// definido y vale `false`.
declare const __VET24_LAB__: boolean | undefined;

export const IS_LAB: boolean = typeof __VET24_LAB__ === "boolean" && __VET24_LAB__;
