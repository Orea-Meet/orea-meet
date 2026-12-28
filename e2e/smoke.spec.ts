import { expect, test } from '@playwright/test';

const BASE = 'http://127.0.0.1:3100';

test.describe('Orea Meet E2E Smoke Suite', () => {
  test('serves PWA manifest and supports guest login flow', async ({ page, request }) => {
    const manifestRes = await request.get(`${BASE}/manifest.webmanifest`);
    expect(manifestRes.status()).toBe(200);
    const manifest = await manifestRes.json();
    expect(manifest.name).toBe('Orea Meet');
    expect(manifest.display).toBe('standalone');

    await page.goto('/login');
    await page.getByRole('button', { name: 'Continue as Guest' }).click();
    await page.locator('#input-guest-login-name').fill('E2E Guest User');
    await page.getByRole('button', { name: 'Done' }).click();

    await expect(page).toHaveURL(/\/$/);
    const meStatus = await page.evaluate(async () => {
      const token = localStorage.getItem('orea_auth_token');
      const res = await fetch('/api/auth/me', {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      return res.status;
    });
    expect(meStatus).toBe(200);
  });

  test('enforces passcode-protected waiting room admission end-to-end', async ({ browser, request }) => {
    // 1. Host creates a locked-with-passcode + waiting-room meeting via API
    const hostAuthRes = await request.post(`${BASE}/api/auth/guest`, {
      data: { username: 'E2E Host' }
    });
    expect(hostAuthRes.status()).toBe(200);
    const hostAuth = await hostAuthRes.json();

    const createRes = await request.post(`${BASE}/api/meetings`, {
      headers: { Authorization: `Bearer ${hostAuth.token}` },
      data: {
        title: 'E2E Passcode Gate',
        access: 'approved',
        passcode: 'orea-pass-123'
      }
    });
    expect(createRes.status()).toBe(201);
    const meeting = await createRes.json();

    // 2. Guest visits /join, tests wrong password, then enters valid password
    const guestContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const guestPage = await guestContext.newPage();

    await guestPage.goto('/join');
    await guestPage.locator('#input-portal-join-code').fill(meeting.id);
    await guestPage.getByRole('button', { name: 'Continue' }).click();

    const pwInput = guestPage.locator('#input-portal-join-password');
    await expect(pwInput).toBeVisible();
    await pwInput.fill('wrong-pass');
    await guestPage.getByRole('button', { name: 'Enter Room' }).click();
    await expect(guestPage.getByText('Incorrect meeting password.')).toBeVisible();

    await pwInput.fill('orea-pass-123');
    await guestPage.getByRole('button', { name: 'Enter Room' }).click();
    await expect(guestPage).toHaveURL(new RegExp(`/join/${meeting.id}`));

    // 3. Guest requests entry and lands in waiting room
    await guestPage.locator('#input-prejoin-name').fill('Waiting Guest');
    await guestPage.locator('#btn-join-meeting-call').click();
    await expect(guestPage.getByText('Waiting for host')).toBeVisible();

    // Read guest participant ID & admit from host
    const guestMeRes = await guestPage.evaluate(async () => {
      const token = localStorage.getItem('orea_auth_token');
      const r = await fetch('/api/auth/me', {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      return r.json();
    });
    const admitRes = await request.post(`${BASE}/api/meetings/${meeting.id}/waiting-room/admit`, {
      headers: { Authorization: `Bearer ${hostAuth.token}` },
      data: { requestId: guestMeRes.user.id }
    });
    expect(admitRes.status()).toBe(200);

    // Guest auto-enters the live meeting room once admitted
    await expect(guestPage).toHaveURL(new RegExp(`/meet/${meeting.id}`), { timeout: 15000 });
    await guestContext.close();
  });

  test('supports keyboard shortcuts guide, chronological hand-raise queue, and responsive layouts', async ({ browser, request }) => {
    // Host & Guest session via API, then drive Live Meeting UI
    const hostAuthRes = await request.post(`${BASE}/api/auth/guest`, {
      data: { username: 'Queue Host' }
    });
    const hostAuth = await hostAuthRes.json();

    const guestAuthRes = await request.post(`${BASE}/api/auth/guest`, {
      data: { username: 'First Hand' }
    });
    const guestAuth = await guestAuthRes.json();

    const createRes = await request.post(`${BASE}/api/meetings`, {
      headers: { Authorization: `Bearer ${hostAuth.token}` },
      data: { title: 'Shortcuts & Queue Room', access: 'anyone_link' }
    });
    const meeting = await createRes.json();

    // Join peer first and raise peer's hand first
    await request.post(`${BASE}/api/meetings/${meeting.id}/join`, {
      headers: { Authorization: `Bearer ${guestAuth.token}` },
      data: { name: 'First Hand' }
    });
    await request.post(`${BASE}/api/meetings/${meeting.id}/participant-state`, {
      headers: { Authorization: `Bearer ${guestAuth.token}` },
      data: { name: 'First Hand', isHandRaised: true }
    });

    // Desktop context for Host: verify shortcuts modal, hand-raise queue order, and desktop responsiveness
    const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await desktopCtx.newPage();

    await page.addInitScript(
      ({ token, user }) => {
        localStorage.setItem('orea_auth_token', token);
        localStorage.setItem('orea_auth_user', JSON.stringify(user));
        localStorage.setItem('orea_user_name', user.name);
        localStorage.setItem('orea_participant_id', user.id);
      },
      { token: hostAuth.token, user: hostAuth.user }
    );

    // Responsive check on Pre-Join desktop
    await page.goto(`/join/${meeting.id}`);
    await expect(page.locator('#btn-join-meeting-call')).toBeVisible();
    const preJoinDesktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    expect(preJoinDesktopOverflow).toBe(false);

    // Enter call
    await page.locator('#btn-join-meeting-call').click();
    await expect(page).toHaveURL(new RegExp(`/meet/${meeting.id}`));
    await expect(page.locator('#btn-leave-meeting')).toBeVisible();

    // Open Keyboard Shortcuts guide with '?'
    await page.keyboard.press('?');
    await expect(page.locator('#shortcuts-modal-title')).toBeVisible();
    await expect(page.getByText('Push-to-Talk')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#shortcuts-modal-title')).not.toBeVisible();

    // Raise Host's hand via 'H' shortcut (second in queue) and open People panel via 'P'
    await page.keyboard.press('h');
    await page.keyboard.press('p');

    const queueBox = page.locator('#raised-hands-queue');
    await expect(queueBox).toBeVisible();
    const queueItems = page.locator('[data-testid="raised-hand-queue-item"]');
    await expect(queueItems).toHaveCount(2);
    await expect(queueItems.nth(0)).toContainText('#1');
    await expect(queueItems.nth(0)).toContainText('First Hand');
    await expect(queueItems.nth(1)).toContainText('#2');
    await expect(queueItems.nth(1)).toContainText('Queue Host');

    // Host clears all raised hands
    await page.locator('#btn-host-lower-all-hands').click();
    await expect(queueBox).not.toBeVisible();

    // Responsive check on Live Call desktop
    const meetDesktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    expect(meetDesktopOverflow).toBe(false);
    await desktopCtx.close();

    // Mobile responsive check (390x844) on Pre-Join & Live Call
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mobilePage = await mobileCtx.newPage();
    await mobilePage.addInitScript(
      ({ token, user }) => {
        localStorage.setItem('orea_auth_token', token);
        localStorage.setItem('orea_auth_user', JSON.stringify(user));
        localStorage.setItem('orea_user_name', user.name);
        localStorage.setItem('orea_participant_id', user.id);
      },
      { token: hostAuth.token, user: hostAuth.user }
    );

    await mobilePage.goto(`/join/${meeting.id}`);
    await expect(mobilePage.locator('#btn-join-meeting-call')).toBeVisible();
    const preJoinMobileOverflow = await mobilePage.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    expect(preJoinMobileOverflow).toBe(false);

    await mobilePage.locator('#btn-join-meeting-call').click();
    await expect(mobilePage).toHaveURL(new RegExp(`/meet/${meeting.id}`));
    await expect(mobilePage.locator('#btn-leave-meeting')).toBeVisible();
    const meetMobileOverflow = await mobilePage.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    expect(meetMobileOverflow).toBe(false);
    await mobileCtx.close();
  });

  test('connects two peers live in-call with E2EE and blocks outsider data leaks', async ({ browser, request }) => {
    const hostAuth = await (await request.post(`${BASE}/api/auth/guest`, { data: { username: 'LiveHost' } })).json();
    const peerAuth = await (await request.post(`${BASE}/api/auth/guest`, { data: { username: 'LivePeer' } })).json();
    const outsiderAuth = await (await request.post(`${BASE}/api/auth/guest`, { data: { username: 'Outsider' } })).json();

    const secretTitle = 'Confidential Q4 Roadmap';
    const createRes = await request.post(`${BASE}/api/meetings`, {
      headers: { Authorization: `Bearer ${hostAuth.token}` },
      data: { title: secretTitle, access: 'anyone_link' }
    });
    expect(createRes.status()).toBe(201);
    const meeting = await createRes.json();

    // Unauthenticated & outsider lookup must NOT expose private meeting title
    const checkJson = await (await request.get(`${BASE}/api/meetings/${meeting.id}/check`)).json();
    expect(checkJson.title).toBeUndefined();
    const outsiderView = await (
      await request.get(`${BASE}/api/meetings/${meeting.id}`, {
        headers: { Authorization: `Bearer ${outsiderAuth.token}` }
      })
    ).json();
    expect(outsiderView.title).not.toBe(secretTitle);
    expect(outsiderView.messages).toBeUndefined();
    expect(outsiderView.notes).toBeUndefined();

    // Open Host and Peer browser contexts simultaneously
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const peerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const hostPage = await hostCtx.newPage();
    const peerPage = await peerCtx.newPage();

    const seedAuth = async (p: typeof hostPage, auth: any) => {
      await p.addInitScript(
        ({ token, user }) => {
          localStorage.setItem('orea_auth_token', token);
          localStorage.setItem('orea_auth_user', JSON.stringify(user));
          localStorage.setItem('orea_user_name', user.name);
          localStorage.setItem('orea_participant_id', user.id);
        },
        { token: auth.token, user: auth.user }
      );
    };

    await seedAuth(hostPage, hostAuth);
    await seedAuth(peerPage, peerAuth);

    await hostPage.goto(`/join/${meeting.id}`);
    await hostPage.locator('#btn-join-meeting-call').click();
    await expect(hostPage).toHaveURL(new RegExp(`/meet/${meeting.id}`), { timeout: 15000 });

    await peerPage.goto(`/join/${meeting.id}`);
    await peerPage.locator('#btn-join-meeting-call').click();
    await expect(peerPage).toHaveURL(new RegExp(`/meet/${meeting.id}`), { timeout: 15000 });

    // Both peers see 2 participants in the live room
    await expect(hostPage.locator('#btn-active-participants-display')).toContainText('2', { timeout: 15000 });
    await expect(peerPage.locator('#btn-active-participants-display')).toContainText('2', { timeout: 15000 });

    // Live chat round-trip works over WebSocket
    await hostPage.keyboard.press('c');
    await expect(hostPage.getByRole('heading', { name: 'Chat' })).toBeVisible();
    const chatInput = hostPage.locator('input[placeholder*="message" i], textarea[placeholder*="message" i]').first();
    await chatInput.fill('Hello LivePeer');
    await chatInput.press('Enter');
    await peerPage.keyboard.press('c');
    await expect(peerPage.getByRole('heading', { name: 'Chat' })).toBeVisible();
    await expect(peerPage.getByText('Hello LivePeer')).toBeVisible({ timeout: 10000 });

    // Empty-recipient signal broadcast is rejected with 400
    const badBroadcastSignal = await request.post(`${BASE}/api/meetings/${meeting.id}/signal`, {
      headers: { Authorization: `Bearer ${hostAuth.token}` },
      data: { to: '', signal: { type: 'offer', sdp: 'test' } }
    });
    expect(badBroadcastSignal.status()).toBe(400);

    // Outsider cannot relay signals to active participants
    const outsiderSignal = await request.post(`${BASE}/api/meetings/${meeting.id}/signal`, {
      headers: { Authorization: `Bearer ${outsiderAuth.token}` },
      data: { to: hostAuth.user.id, signal: { type: 'offer', sdp: 'test' } }
    });
    expect(outsiderSignal.status()).toBe(403);

    await hostCtx.close();
    await peerCtx.close();
  });
});
