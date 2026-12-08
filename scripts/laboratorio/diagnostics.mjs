export class LabDiagnostic extends Error {}

export function runLab(command) {
  try {
    command();
  } catch (error) {
    console.error(error instanceof LabDiagnostic ? error.message : "LAB_OPERATION_FAILED");
    process.exitCode = 1;
  }
}
