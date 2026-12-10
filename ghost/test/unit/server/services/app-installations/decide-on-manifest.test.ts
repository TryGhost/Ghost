import assert from 'node:assert/strict';
import type { AppManifest } from '@tryghost/app-contracts/manifest';
import {
  approvalWrite,
  changesFrom,
  decideOnManifest,
  recheckWrite,
} from '../../../../../core/server/services/app-installations/decide-on-manifest';
import type { LoadedManifest } from '../../../../../core/server/services/app-installations/load-manifest';
import { FIXTURE_BACKEND_KEY, FIXTURE_IDENTITY_KEY } from '../../../../utils/app-identity';

const MANIFEST_URL = 'https://podcast.example.com/ghost-app.json';

const approvedManifest: AppManifest = {
  id: 'com.example.podcast',
  name: 'Podcast',
  description: 'Publish episodes.',
  author: { name: 'Example Audio', url: 'https://example.com/' },
  accent_color: '#ff5500',
  icon: { name: 'audio-lines' },
  surfaces: [{ type: 'admin_page', url: 'https://podcast.example.com/admin' }],
  scopes: [],
  manifest_url: MANIFEST_URL,
  identity_key: FIXTURE_IDENTITY_KEY,
  backend_key: FIXTURE_BACKEND_KEY,
  development: false,
};

const current = {
  manifest_id: 'approved-manifest',
  manifest_url: MANIFEST_URL,
  manifest: approvedManifest,
};

/** A loaded manifest as the loader returns it, with a digest made from its contents. */
function loaded(overrides: Partial<AppManifest> = {}): LoadedManifest {
  const manifest = { ...approvedManifest, ...overrides };
  const serialised = JSON.stringify(manifest);
  return {
    manifestUrl: manifest.manifest_url,
    manifest,
    serialised,
    digest: JSON.stringify(manifest),
    identityKeyThumbprint: 'identity',
    backendKeyThumbprint: 'backend',
  };
}

const silent = { description: 'Episodes and players.' };
const needsApproval = { name: 'Podcasts' };
const SILENT_CHANGES = [{ kind: 'field' as const, path: 'description', requires_approval: false }];
const APPROVAL_CHANGES = [{ kind: 'field' as const, path: 'name', requires_approval: true }];

const pending = { id: 'pending-manifest', digest: loaded(needsApproval).digest };

describe('decideOnManifest', function () {
  it('returns the changes the decision was based on', function () {
    assert.deepEqual(
      decideOnManifest({ current, pending: null, loaded: loaded({ ...silent, ...needsApproval }) })
        .changes,
      [
        { kind: 'field', path: 'description', requires_approval: false },
        { kind: 'field', path: 'name', requires_approval: true },
      ],
    );
    assert.deepEqual(decideOnManifest({ current, pending: null, loaded: loaded() }).changes, []);
  });

  describe('with nothing pending', function () {
    it('does nothing when the approved manifest is loaded again', function () {
      assert.equal(
        decideOnManifest({ current, pending: null, loaded: loaded() }).kind,
        'unchanged',
      );
    });

    it('applies silent changes', function () {
      assert.equal(
        decideOnManifest({ current, pending: null, loaded: loaded(silent) }).kind,
        'apply',
      );
    });

    it('suspends on changes that need approval', function () {
      assert.equal(
        decideOnManifest({ current, pending: null, loaded: loaded(needsApproval) }).kind,
        'suspend',
      );
    });

    it('suspends when only some of the changes are silent', function () {
      assert.equal(
        decideOnManifest({
          current,
          pending: null,
          loaded: loaded({ ...silent, ...needsApproval }),
        }).kind,
        'suspend',
      );
    });

    it('suspends when the manifest moves to another URL', function () {
      assert.equal(
        decideOnManifest({
          current,
          pending: null,
          loaded: loaded({ manifest_url: 'https://podcast.example.com/v2/ghost-app.json' }),
        }).kind,
        'suspend',
      );
    });

    it('applies a new backend key silently', function () {
      assert.equal(
        decideOnManifest({
          current,
          pending: null,
          loaded: loaded({ backend_key: { ...FIXTURE_BACKEND_KEY, x: FIXTURE_IDENTITY_KEY.x } }),
        }).kind,
        'apply',
      );
    });
  });

  describe('with a pending manifest', function () {
    it('uses the pending manifest when it is the one loaded, saying which it is', function () {
      assert.deepEqual(decideOnManifest({ current, pending, loaded: loaded(needsApproval) }), {
        kind: 'use_pending',
        changes: [{ kind: 'field', path: 'name', requires_approval: true }],
        pendingManifestId: 'pending-manifest',
      });
    });

    it('applies the approved manifest again when the app reverts the pending changes', function () {
      assert.equal(decideOnManifest({ current, pending, loaded: loaded() }).kind, 'resume');
    });

    it('applies a silent change and clears the pending changes', function () {
      assert.equal(decideOnManifest({ current, pending, loaded: loaded(silent) }).kind, 'resume');
    });

    it('suspends on different changes that need approval, replacing the pending ones', function () {
      assert.equal(
        decideOnManifest({ current, pending, loaded: loaded({ name: 'Podcasts!' }) }).kind,
        'suspend',
      );
    });

    it('matches the pending manifest by URL as well as contents', function () {
      assert.equal(
        decideOnManifest({
          current,
          pending,
          loaded: loaded({
            ...needsApproval,
            manifest_url: 'https://podcast.example.com/v2/ghost-app.json',
          }),
        }).kind,
        'suspend',
      );
    });
  });
});

describe('approvalWrite', function () {
  it('writes nothing for the approved manifest with nothing pending', function () {
    assert.deepEqual(approvalWrite({ current, pending: null, loaded: loaded() }), {
      kind: 'nothing',
    });
  });

  it('approves the pending manifest’s row', function () {
    assert.deepEqual(approvalWrite({ current, pending, loaded: loaded(needsApproval) }), {
      kind: 'approve_existing',
      manifestId: 'pending-manifest',
    });
  });

  // The app went back to the approved manifest, and approving it discards the pending one.
  it('approves the approved manifest’s row again when nothing differs from it', function () {
    assert.deepEqual(approvalWrite({ current, pending, loaded: loaded() }), {
      kind: 'approve_existing',
      manifestId: 'approved-manifest',
    });
  });

  it('adds an approval row for any other manifest, which becomes the approved one', function () {
    for (const [name, manifest, pendingManifest, requiresApproval, changes] of [
      ['silent changes', loaded(silent), null, false, SILENT_CHANGES],
      [
        'silent changes kept after reverting the pending ones',
        loaded(silent),
        pending,
        false,
        SILENT_CHANGES,
      ],
      [
        'changes that need approval',
        loaded({ ...silent, ...needsApproval }),
        null,
        true,
        [...SILENT_CHANGES, ...APPROVAL_CHANGES],
      ],
    ] as const) {
      assert.deepEqual(
        approvalWrite({ current, pending: pendingManifest, loaded: manifest }),
        {
          kind: 'add_approved',
          row: { loaded: manifest, source: 'approval', requiresApproval, changes },
        },
        name,
      );
    }
  });
});

describe('recheckWrite', function () {
  it('writes nothing for the approved manifest or the pending one', function () {
    assert.deepEqual(recheckWrite({ current, pending: null, loaded: loaded() }, 'publisher'), {
      kind: 'nothing',
    });
    assert.deepEqual(
      recheckWrite({ current, pending, loaded: loaded(needsApproval) }, 'publisher'),
      {
        kind: 'nothing',
      },
    );
  });

  it('adds a row for silent changes, which becomes the approved manifest', function () {
    const manifest = loaded(silent);
    assert.deepEqual(recheckWrite({ current, pending: null, loaded: manifest }, 'publisher'), {
      kind: 'add_approved',
      row: { loaded: manifest, source: 'update', requiresApproval: false, changes: SILENT_CHANGES },
    });
  });

  it('adds a resume row when the app reverted the pending changes, which lifts the suspension', function () {
    const manifest = loaded();
    assert.deepEqual(recheckWrite({ current, pending, loaded: manifest }, 'publisher'), {
      kind: 'add_approved',
      row: { loaded: manifest, source: 'resume', requiresApproval: false, changes: [] },
    });
  });

  it('adds a row for changes that need approval, which becomes the pending manifest', function () {
    const manifest = loaded(needsApproval);
    assert.deepEqual(recheckWrite({ current, pending: null, loaded: manifest }, 'publisher'), {
      kind: 'add_pending',
      row: {
        loaded: manifest,
        source: 'update',
        requiresApproval: true,
        changes: APPROVAL_CHANGES,
      },
    });
  });
});

describe('recheckWrite for an app the site’s config approves', function () {
  it('applies changes that need approval, without suspending the app', function () {
    const manifest = loaded(needsApproval);
    assert.deepEqual(recheckWrite({ current, pending: null, loaded: manifest }, 'config'), {
      kind: 'add_approved',
      row: {
        loaded: manifest,
        source: 'update',
        requiresApproval: false,
        changes: APPROVAL_CHANGES,
      },
    });
  });

  it('approves a manifest left pending from before, rather than waiting on it', function () {
    assert.deepEqual(recheckWrite({ current, pending, loaded: loaded(needsApproval) }, 'config'), {
      kind: 'approve_existing',
      manifestId: pending.id,
    });
  });

  it('applies silent changes and writes nothing for the approved manifest, as for any app', function () {
    const manifest = loaded(silent);
    assert.deepEqual(
      recheckWrite({ current, pending: null, loaded: manifest }, 'config'),
      recheckWrite({ current, pending: null, loaded: manifest }, 'publisher'),
    );
    assert.deepEqual(recheckWrite({ current, pending: null, loaded: loaded() }, 'config'), {
      kind: 'nothing',
    });
  });
});

describe('a change to scopes alone', function () {
  const reading = {
    ...current,
    manifest: {
      ...approvedManifest,
      scopes: ['post:read' as const],
    },
  };
  const removed = [
    {
      kind: 'scope' as const,
      scope: 'post:read' as const,
      change: 'removed' as const,
    },
  ];

  it('applies a removed scope at once, as it narrows access', function () {
    const manifest = loaded();
    assert.deepEqual(
      recheckWrite({ current: reading, pending: null, loaded: manifest }, 'publisher'),
      {
        kind: 'add_approved',
        row: { loaded: manifest, source: 'update', requiresApproval: false, changes: removed },
      },
    );
  });

  it('approves a removed scope as a new row, not the old manifest again', function () {
    const manifest = loaded();
    assert.deepEqual(approvalWrite({ current: reading, pending: null, loaded: manifest }), {
      kind: 'add_approved',
      row: { loaded: manifest, source: 'approval', requiresApproval: false, changes: removed },
    });
  });

  it('suspends the app for a new scope, and lists it in the preview', function () {
    const manifest = loaded({ scopes: ['post:edit'] });
    assert.equal(
      recheckWrite({ current, pending: null, loaded: manifest }, 'publisher').kind,
      'add_pending',
    );
    assert.deepEqual(changesFrom(current, manifest), [
      { kind: 'scope', scope: 'post:edit', change: 'added' },
    ]);
  });
});
