import { NextResponse } from 'next/server';
import { resolveTenantRequest } from '@/src/server/tenant/resolve';

/**
 * Public, read-only church context for the current browser.
 *
 * The auth screens need to know whether this browser is already bound to a
 * church (its host identifies one, or the httpOnly `tenant_slug` cookie set at
 * registration/verification does) before showing the "choose your church"
 * card. The cookie is httpOnly, so the client cannot read it directly.
 *
 * Only the public identity of an active church is returned - the same slug and
 * name already listed in the public directory. No user data, connection
 * details, or error detail is exposed.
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
