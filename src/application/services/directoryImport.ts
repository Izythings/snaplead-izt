import { validateDirectoryForm, type DirectoryFormValues, type DirectoryImportReport } from "../../domain/leads/directoryImport";
import type { DataGateway } from "../ports/dataGateway";

export type DirectoryImportOutcome =
  | { ok: true; report: DirectoryImportReport }
  | { ok: false; error: string };

export const createDirectoryImporter = (gateway: Pick<DataGateway, "invokeImportDirectory">) => ({
  run: async (values: DirectoryFormValues): Promise<DirectoryImportOutcome> => {
    const validation = validateDirectoryForm(values);
    if (!validation.ok) return validation;
    try {
      return { ok: true, report: await gateway.invokeImportDirectory(validation.request) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  },
});
