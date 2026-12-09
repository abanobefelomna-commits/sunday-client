import { platformQueryOne } from '../platform/db.ts';
import { listChurchCreationCodes } from './codes.ts';
import {
  churchCodeSchemaReadiness,
  listChurchJoinCodes,
} from './church-join-codes.ts';

export interface SuperAdminDashboardStats {
  activeCodes: number;
  totalChurches: number;
  exhaustedCodes: number | null;
  expiredCodes: number;
  revokedCodes: number | null;
  activeByType: {
    churchCreation: number;
    membership: number;
    administrator: number;
    priest: number;
    classLeader: number;
  };
  schema: Awaited<ReturnType<typeof churchCodeSchemaReadiness>>;
}

/** Counts use the same status rows returned by the two code tables. */
export async function getSuperAdminDashboardStats(): Promise<SuperAdminDashboardStats> {
  const [creationCodes, churchCodes, count, schema] = await Promise.all([
    listChurchCreationCodes(),
    listChurchJoinCodes(),
    platformQueryOne<{ total: number }>(
      `SELECT COUNT(*)::int AS "total"
       FROM "churches"
       WHERE "status" <> 'archived'`,
    ),
    churchCodeSchemaReadiness(),
  ]);

  const actualChurchCodes = churchCodes.filter((code) => code.codeId !== null);
  const codeStatuses = [
    ...creationCodes.map((code) => code.status === 'depleted' ? 'used' : code.status),
    ...actualChurchCodes.map((code) => code.status),
  ];
  const activeByType = {
    churchCreation: creationCodes.filter((code) => code.status === 'active').length,
    membership: actualChurchCodes.filter((code) => code.purpose === 'join' && code.status === 'active').length,
    administrator: actualChurchCodes.filter((code) => code.purpose === 'admin' && code.status === 'active').length,
    priest: actualChurchCodes.filter((code) => code.purpose === 'priest' && code.status === 'active').length,
    classLeader: actualChurchCodes.filter((code) => code.purpose === 'class_leader' && code.status === 'active').length,
  };

  return {
    activeCodes: codeStatuses.filter((status) => status === 'active').length,
    totalChurches: count?.total ?? 0,
    // Migration 008 is required to distinguish exhausted one-use codes from
    // explicit revocations. Use null (rendered as an em dash) until verified.
    exhaustedCodes: schema.migration008Applied
      ? codeStatuses.filter((status) => status === 'used').length
      : null,
    expiredCodes: codeStatuses.filter((status) => status === 'expired').length,
    revokedCodes: schema.migration008Applied
      ? codeStatuses.filter((status) => status === 'revoked').length
      : null,
    activeByType,
    schema,
  };
}
