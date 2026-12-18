import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
for (const app of ['web','api','worker']) {
  test(app + ' has a private, buildable workspace manifest', () => {
    const pkg = JSON.parse(readFileSync(new URL('../apps/' + app + '/package.json', import.meta.url)));
    assert.equal(pkg.private, true);
    assert.ok(pkg.scripts.build && pkg.scripts.start);
    assert.ok(pkg.dependencies[app === 'web' ? 'next' : '@nestjs/core']);
  });
}
