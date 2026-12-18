export interface ClientDataManifest {
  catalog: string;
  meta: string;
  search: Record<string, string>;
}

export function paperHash(bytes: Uint8Array): string;

export function buildClientData(root?: string): {
  manifest: ClientDataManifest;
  files: Record<string, string>;
};

export function writeClientData(root?: string): ClientDataManifest;
