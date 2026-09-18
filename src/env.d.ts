declare namespace App {
  interface Locals {
    /** Identidade vinda de cookie com assinatura válida. */
    user?: { id: string };
    /** Só existe quando a membership (user, org) é válida neste request. */
    tenant?: import('./lib/snapshot').Tenant;
    papeis?: string[];
    snapshotVersion?: number;
  }
  interface SessionData {
    ultimoLogin: string;
  }
}
