import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeHtmlEntities,
  parseSanitizedHtmlToAst,
  sanitizeSafeHtmlUri,
} from './safe-html-ast.ts';

test('parseSanitizedHtmlToAst parses allowlisted headings, lists, links, tables, and void tags', () => {
  const html =
    '<h2 id="intro">Studio Overview</h2>' +
    '<p>Visit <a href="https://manfund.example/work" title="Work">our reel</a> or <a href="/orgs/demo">profile</a> or <a href="mailto:crew@manfund.example">email</a>.</p>' +
    '<ul><li>Camera<br>Department</li><li>Sound</li></ul>' +
    '<table><thead><tr><th style="text-align: center">Role</th></tr></thead><tbody><tr><td colspan="2" style="text-align: right">Gaffer</td></tr></tbody></table>' +
    '<hr>' +
    '<img src="https://cdn.manfund.example/still.jpg" alt="Set still" width="640" height="360">';

  const ast = parseSanitizedHtmlToAst(html);
  assert.equal(ast.length, 6);

  assert.deepEqual(ast[0], {
    type: 'element',
    tag: 'h2',
    attrs: { id: 'intro' },
    children: [{ type: 'text', value: 'Studio Overview' }],
  });

  const para = ast[1];
  assert.equal(para.type, 'element');
  if (para.type === 'element') {
    assert.equal(para.tag, 'p');
    const externalLink = para.children[1];
    assert.equal(externalLink.type, 'element');
    if (externalLink.type === 'element') {
      assert.equal(externalLink.attrs.href, 'https://manfund.example/work');
      assert.equal(externalLink.attrs.target, '_blank');
      assert.equal(externalLink.attrs.rel, 'noopener noreferrer');
      assert.equal(externalLink.attrs.title, 'Work');
    }
    const relLink = para.children[3];
    assert.equal(relLink.type, 'element');
    if (relLink.type === 'element') {
      assert.equal(relLink.attrs.href, '/orgs/demo');
      assert.equal(relLink.attrs.target, undefined);
    }
    const mailLink = para.children[5];
    assert.equal(mailLink.type, 'element');
    if (mailLink.type === 'element') {
      assert.equal(mailLink.attrs.href, 'mailto:crew@manfund.example');
    }
  }

  const list = ast[2];
  assert.equal(list.type, 'element');
  if (list.type === 'element') {
    assert.equal(list.tag, 'ul');
    const firstLi = list.children[0];
    assert.equal(firstLi.type, 'element');
    if (firstLi.type === 'element') {
      assert.deepEqual(firstLi.children, [
        { type: 'text', value: 'Camera' },
        { type: 'br' },
        { type: 'text', value: 'Department' },
      ]);
    }
  }

  const table = ast[3];
  assert.equal(table.type, 'element');
  if (table.type === 'element') {
    assert.equal(table.tag, 'table');
    const thead = table.children[0];
    if (thead.type === 'element') {
      const tr = thead.children[0];
      if (tr.type === 'element') {
        const th = tr.children[0];
        if (th.type === 'element') {
          assert.equal(th.textAlign, 'center');
        }
      }
    }
  }

  assert.deepEqual(ast[4], { type: 'hr' });
  assert.deepEqual(ast[5], {
    type: 'img',
    src: 'https://cdn.manfund.example/still.jpg',
    alt: 'Set still',
    width: 640,
    height: 360,
  });
});

test('parseSanitizedHtmlToAst fails closed on scripts, event handlers, unsafe URIs, and BIDI characters', () => {
  const nasty =
    '<p onclick="alert(1)" style="position:fixed">Hello\u202EWorld</p>' +
    '<script>alert("xss")</script>' +
    '<iframe src="https://evil.example"></iframe>' +
    '<svg onload="alert(1)"><circle /></svg>' +
    '<a href="java&#x09;script:alert(1)">BadLink</a>' +
    '<a href="//evil.example/phish">ProtoRel</a>' +
    '<img src="javascript:alert(1)" alt="bad">' +
    '<img src="/local-only.png" alt="relative">' +
    '<unknown-widget>KeptText</unknown-widget>';

  const ast = parseSanitizedHtmlToAst(nasty);

  assert.deepEqual(ast[0], {
    type: 'element',
    tag: 'p',
    attrs: {},
    children: [{ type: 'text', value: 'HelloWorld' }],
  });

  // script, iframe, svg subtrees are dropped; unsafe <a> href stripped; unsafe <img> dropped; unknown tag unwrapped
  const json = JSON.stringify(ast);
  assert.equal(json.includes('alert('), false);
  assert.equal(json.includes('evil.example'), false);
  assert.equal(json.includes('onclick'), false);
  assert.equal(json.includes('position:fixed'), false);
  assert.equal(json.includes('<script'), false);
  assert.equal(json.includes('javascript:'), false);
  assert.equal(json.includes('BadLink'), true);
  assert.equal(json.includes('KeptText'), true);
  assert.equal(ast.some((n) => n.type === 'img'), false);
});

test('decodeHtmlEntities and sanitizeSafeHtmlUri handle entities and protocol edges cleanly', () => {
  assert.equal(decodeHtmlEntities('A &amp; B &lt;3 &#39;ok&#39; &#x2014;'), "A & B <3 'ok' \u2014");
  assert.equal(sanitizeSafeHtmlUri('https://example.com/a?b=1', 'link'), 'https://example.com/a?b=1');
  assert.equal(sanitizeSafeHtmlUri('tel:+91-9876543210', 'link'), 'tel:+91-9876543210');
  assert.equal(sanitizeSafeHtmlUri('#section-1', 'link'), '#section-1');
  assert.equal(sanitizeSafeHtmlUri('/orgs/test', 'link'), '/orgs/test');
  assert.equal(sanitizeSafeHtmlUri('data:text/html,<script>', 'image'), null);
  assert.equal(sanitizeSafeHtmlUri('vbscript:msgbox(1)', 'link'), null);
});

test('parseSanitizedHtmlToAst and sanitizeSafeHtmlUri strip entity-encoded BIDI overrides', () => {
  const astHex = parseSanitizedHtmlToAst('<p>Pay &#x202E;100</p>');
  assert.deepEqual(astHex, [
    {
      type: 'element',
      tag: 'p',
      attrs: {},
      children: [{ type: 'text', value: 'Pay 100' }],
    },
  ]);

  const astDec = parseSanitizedHtmlToAst('<p>Pay &#8238;100&#x2066;&#xFEFF;</p>');
  assert.deepEqual(astDec, [
    {
      type: 'element',
      tag: 'p',
      attrs: {},
      children: [{ type: 'text', value: 'Pay 100' }],
    },
  ]);

  const astAttr = parseSanitizedHtmlToAst(
    '<a href="https://example.com/&#x202E;spoof" title="safe&#x202E;spoof">link</a>',
  );
  assert.deepEqual(astAttr, [
    {
      type: 'element',
      tag: 'a',
      attrs: {
        href: 'https://example.com/spoof',
        title: 'safespoof',
        rel: 'noopener noreferrer',
        target: '_blank',
      },
      children: [{ type: 'text', value: 'link' }],
    },
  ]);

  assert.equal(
    sanitizeSafeHtmlUri('https://example.com/&#x202E;spoof', 'link'),
    'https://example.com/spoof',
  );
});
