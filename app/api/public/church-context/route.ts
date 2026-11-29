import { NextResponse } from 'next/server';
import { resolveTenantRequest } from '@/src/server/tenant/resolve';

/**
 * Public, read-only church context for the current host.
 *
 * The auth screens need to know whether this browser is already on a church's
 * domain (or has a valid tenant hint) before showing the "choose your church"
 * card. The tenant cookie is httpOnly, so the client cannot read it.
 *
 * Only the public identity of an active church is returned — the same slug and
 * name already listed in the public directory. No user data, no database
 * connection details, and no error detail.
 */
export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'no-store' };
  try {
    const resolution = await resolveTenantRequest(request);
    if (!resolution.ok || resolution.tenant.status !== 'active') {
      return NextResponse.json({ church: null }, { headers });
    }
    return NextResponse.json(
      {
        church: {
          slug: resolution.tenant.slug,
          name: resolution.tenant.name,
        },
      },
      { headers },
    );
  } catch {
    // A platform database hiccup must not break the login screen.
    return NextResponse.json({ church: null }, { headers });
  }
}
