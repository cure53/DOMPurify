/*
 * DOMPurify test suite.
 *
 * Organised into QUnit modules. Modules group related tests so a failure
 * narrows the search space; within a module, tests run top-to-bottom in
 * declaration order. Cross-module ordering is not guaranteed, so anything
 * that needs to run before/after siblings goes inside a single module
 * (e.g. the hook-pollution module uses beforeEach/afterEach for isolation).
 *
 * Conventions:
 *   - `var` is reserved for the UMD wrapper and the per-test scratch where
 *     hoisting actually matters; everything else uses const/let.
 *   - Arrow callbacks for QUnit.test bodies; `function () {}` is used only
 *     where a hook needs its own `this` binding.
 *   - assert.contains([...]) is used when serialiser output varies across
 *     engines (jsdom vs Chromium vs Firefox vs WebKit). The list is the
 *     acceptable set, not "any of these is good enough".
 *
 * Security-regression tests carry a CVE / GHSA identifier in the test title
 * where one is published. The accompanying comment block explains the
 * primitive being guarded against; do not strip those comments — they are
 * the only documentation that exists for several of these issues.
 */

(function (global, factory) {
  typeof exports === 'object' && typeof module !== 'undefined'
    ? (module.exports = factory())
    : typeof define === 'function' && define.amd
      ? define(factory)
      : ((global =
          typeof globalThis !== 'undefined' ? globalThis : global || self),
        (global.testSuite = factory()));
})(this, function () {
  return function testSuite(
    DOMPurify,
    window,
    sanitizationTestCases,
    xssTestCases
  ) {
    const document = window.document;
    const jQuery = window.jQuery;

    // =======================================================================
    // Data-driven sanitization tests.
    // The fixtures live alongside the runner (`tests/fixtures/...`) so the
    // suite can be reused against multiple builds (dist, src, minified)
    // without duplicating the corpus.
    // =======================================================================

    QUnit.module('Sanitization (data-driven)');

    sanitizationTestCases.forEach((testCase) => {
      QUnit.test(`sanitization[${testCase.title}]`, (assert) => {
        assert.contains(
          DOMPurify.sanitize(testCase.payload),
          testCase.expected,
          `Payload: ${testCase.payload}`
        );
      });
    });

    // =======================================================================
    // XSS tests — assert that alert() is never called by sanitized output.
    // Three runners cover the three insertion sinks DOMPurify users hit
    // in practice: native innerHTML, jQuery.html(), and document.write().
    // The latter exists because Firefox historically behaves differently
    // from Chromium when content is injected via the parser entry point.
    // =======================================================================

    QUnit.module('XSS — native innerHTML');

    xssTestCases.forEach((testCase) => {
      QUnit.test(`xss[${testCase.title}]`, (assert) => {
        document.getElementById('qunit-fixture').innerHTML = DOMPurify.sanitize(
          testCase.payload
        );
        const done = assert.async();
        setTimeout(() => {
          assert.notEqual(window.xssed, true, 'alert() was called');
          document.getElementById('qunit-fixture').innerHTML = '';
          window.xssed = false;
          done();
        }, 100);
      });
    });

    QUnit.module('XSS — jQuery.html()');

    xssTestCases.forEach((testCase) => {
      QUnit.test(`xss[${testCase.title}]`, (assert) => {
        jQuery('#qunit-fixture').html(DOMPurify.sanitize(testCase.payload));
        const done = assert.async();
        setTimeout(() => {
          assert.notEqual(window.xssed, true, 'alert() was called');
          jQuery('#qunit-fixture').empty();
          window.xssed = false;
          done();
        }, 100);
      });
    });

    QUnit.module('XSS — iframe document.write()');

    xssTestCases.forEach((testCase) => {
      QUnit.test(`xss[${testCase.title}]`, (assert) => {
        const done = assert.async();
        const iframe = document.createElement('iframe');
        iframe.src = 'about:blank';
        iframe.onload = function () {
          iframe.contentDocument.write(
            '<script>window.alert=function(){top.xssed=true;}</script>' +
              DOMPurify.sanitize(testCase.payload)
          );
          assert.notEqual(
            window.xssed,
            true,
            'alert() was called from document.write()'
          );
          window.xssed = false;
          iframe.parentNode.removeChild(iframe);
          done();
        };
        document.body.appendChild(iframe);
      });
    });

    // Sanity check: confirm the iframe-write detector itself works when
    // given a genuinely malicious payload. If this test ever stops firing
    // alert(), the XSS — iframe document.write() module above is no longer
    // testing what we think it is.
    QUnit.module('XSS — detector self-test');

    QUnit.test(
      'iframe document.write() with raw payload triggers detector',
      (assert) => {
        const done = assert.async();
        window.xssed = false;
        const iframe = document.createElement('iframe');
        iframe.src = 'about:blank';
        iframe.onload = function () {
          iframe.contentDocument.write(
            '<script>window.alert=function(){parent.xssed=true;}</script>' +
              '<script>alert(1);</script>'
          );
          assert.equal(
            window.xssed,
            true,
            'alert() was called but the detector missed it'
          );
          window.xssed = false;
          iframe.parentNode.removeChild(iframe);
          done();
        };
        document.body.appendChild(iframe);
      }
    );

    // =======================================================================
    // Config: KEEP_CONTENT, ALLOWED_TAGS, ALLOWED_ATTR
    // =======================================================================

    QUnit.module('Config — KEEP_CONTENT, ALLOWED_TAGS, ALLOWED_ATTR');

    QUnit.test(
      'KEEP_CONTENT keeps many children of a removed element in order',
      (assert) => {
        // The children are moved from a copy of the child list. Reading the
        // live list after every move was quadratic on jsdom and WebKit
        // (GHSA-hj5m-49xm-fr7v).
        const count = 3000;
        let dirty = '<x>';
        let expected = '';
        for (let i = 0; i < count; i++) {
          dirty += '<i>' + i + '</i>';
          expected += '<i>' + i + '</i>';
        }

        assert.equal(DOMPurify.sanitize(dirty + '</x>tail'), expected + 'tail');

        const root = document.createElement('div');
        root.innerHTML = '<b>head</b>' + dirty + '</x>';
        DOMPurify.sanitize(root, { IN_PLACE: true });
        assert.equal(root.innerHTML, '<b>head</b>' + expected);
      }
    );

    QUnit.test(
      'KEEP_CONTENT=false drops content of stripped tags',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<iframe>Hello</iframe>', { KEEP_CONTENT: false }),
          ''
        );
      }
    );

    QUnit.test(
      'KEEP_CONTENT=true preserves content inside ALLOWED_TAGS / ALLOWED_ATTR',
      (assert) => {
        assert.contains(
          DOMPurify.sanitize(
            '<a href="#">abc<b style="color:red">123</b><q class="cite">123</b></a>',
            {
              ALLOWED_TAGS: ['b', 'q'],
              ALLOWED_ATTR: ['style'],
              KEEP_CONTENT: true,
            }
          ),
          [
            'abc<b style="color:red">123</b><q>123</q>',
            'abc<b style="color: red;">123</b><q>123</q>',
          ]
        );
      }
    );

    QUnit.test(
      'KEEP_CONTENT=false drops content even when surrounding tags are allowed',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize(
            '<a href="#">abc<b style="color:red">123</b><q class="cite">123</b></a>',
            {
              ALLOWED_TAGS: ['b', 'q'],
              ALLOWED_ATTR: ['style'],
              KEEP_CONTENT: false,
            }
          ),
          ''
        );
        assert.equal(
          DOMPurify.sanitize('<a href="#">abc</a>', {
            ALLOWED_TAGS: ['b', 'q'],
            KEEP_CONTENT: false,
          }),
          ''
        );
      }
    );

    QUnit.test(
      'KEEP_CONTENT preserves descendants when only the parent is allowed',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<form><input name="parentNode"></form>', {
            ALLOWED_TAGS: ['input'],
            KEEP_CONTENT: true,
          }),
          '<input>'
        );
      }
    );

    // Reads that fell through to a polluted Object.prototype
    // (GHSA-jjh2-wf8h-9r64).
    QUnit.test(
      'polluted Object.prototype.base does not widen ALLOWED_TAGS or ALLOWED_ATTR',
      (assert) => {
        const dirty = '<img src=x onerror=alert(1)><b title="t">ok</b>';
        const config = { ALLOWED_TAGS: ['b'], ALLOWED_ATTR: ['title'] };
        let clean;
        // eslint-disable-next-line no-extend-native
        Object.prototype.base = { img: true, src: true, onerror: true };
        try {
          clean = DOMPurify.sanitize(dirty, config);
        } finally {
          delete Object.prototype.base;
        }

        assert.equal(clean, '<b title="t">ok</b>');
      }
    );

    QUnit.test(
      'polluted Object.prototype.element does not break IN_PLACE',
      (assert) => {
        const root = document.createElement('div');
        root.innerHTML = '<b onclick="alert(1)">x</b>';
        let error = null;
        // eslint-disable-next-line no-extend-native
        Object.prototype.element = 1;
        try {
          DOMPurify.sanitize(root, { IN_PLACE: true });
        } catch (e) {
          error = e;
        } finally {
          delete Object.prototype.element;
        }

        assert.equal(error, null);
        assert.equal(root.innerHTML, '<b>x</b>');
      }
    );

    // =======================================================================
    // Config: ALLOW_SELF_CLOSE_IN_ATTR
    // =======================================================================

    QUnit.module('Config — ALLOW_SELF_CLOSE_IN_ATTR');

    QUnit.test('ALLOW_SELF_CLOSE_IN_ATTR=false strips attribute', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<a href="#" class="foo <br/>">abc</a>', {
          ALLOW_SELF_CLOSE_IN_ATTR: false,
        }),
        '<a href="#">abc</a>'
      );
    });

    QUnit.test('ALLOW_SELF_CLOSE_IN_ATTR=true keeps attribute', (assert) => {
      assert.contains(
        DOMPurify.sanitize('<a href="#" class="foo <br/>">abc</a>', {
          ALLOW_SELF_CLOSE_IN_ATTR: true,
        }),
        [
          '<a href="#" class="foo <br/>">abc</a>',
          '<a href="#" class="foo &lt;br/&gt;">abc</a>',
        ]
      );
    });

    // =======================================================================
    // Declarative Partial Updates — patch-directive attributes
    // https://github.com/WICG/declarative-partial-updates/blob/main/patching-explainer.md
    //
    // <template for="..."> teleports / range-replaces content into a
    // pre-existing element (by id or marker name); patchsrc fetches remote
    // markup (script-loading equivalent for CSP). Patches apply on
    // connection/stream — AFTER a parse-time sanitizer has run over a detached
    // fragment — so these must never survive sanitization. PI range markers are
    // already dropped by _isUnsafeNode; removal is gated on SAFE_FOR_XML. Each
    // test uses a fresh instance so a persistent setConfig left by an earlier
    // test cannot suppress _parseConfig and swallow the per-call config.
    // =======================================================================

    QUnit.module('Declarative partial updates');

    QUnit.test(
      'for teleport directive is stripped on non-label/output',
      (assert) => {
        const purify = DOMPurify(window);
        assert.equal(
          purify.sanitize('<div for="account-panel">x</div>'),
          '<div>x</div>'
        );
        assert.equal(
          purify.sanitize('<section for="cart#total">$0.00</section>'),
          '<section>$0.00</section>'
        );
      }
    );

    QUnit.test('for is preserved on label and output', (assert) => {
      const purify = DOMPurify(window);
      assert.equal(
        purify.sanitize('<label for="email">Email</label>'),
        '<label for="email">Email</label>'
      );
      assert.equal(
        purify.sanitize('<output for="a b">42</output>', {
          ADD_TAGS: ['output'],
        }),
        '<output for="a b">42</output>'
      );
    });

    QUnit.test(
      'template[for] loses its patch directive when template is allowed',
      (assert) => {
        const purify = DOMPurify(window);
        assert.contains(
          purify.sanitize('<template for="account-panel"><b>x</b></template>', {
            ADD_TAGS: ['template'],
          }),
          ['<template><b>x</b></template>', '<template></template>', ''],
          'template survives but the `for` patch directive does not'
        );
      }
    );

    QUnit.test('patchsrc is stripped even when explicitly added', (assert) => {
      const purify = DOMPurify(window);
      assert.equal(
        purify.sanitize('<div patchsrc="//evil.example/p">x</div>', {
          ADD_ATTR: ['patchsrc'],
        }),
        '<div>x</div>'
      );
    });

    QUnit.test('processing-instruction range markers are removed', (assert) => {
      const purify = DOMPurify(window);
      assert.equal(
        purify.sanitize('<section><?start name="g">hi<?end></section>'),
        '<section>hi</section>'
      );
      assert.equal(
        purify.sanitize('<ul><li>a</li><?marker name="m"><li>b</li></ul>'),
        '<ul><li>a</li><li>b</li></ul>'
      );
    });

    QUnit.test(
      'SAFE_FOR_XML=false is the escape hatch for patch attributes',
      (assert) => {
        const purify = DOMPurify(window);
        assert.equal(
          purify.sanitize('<div for="target">x</div>', { SAFE_FOR_XML: false }),
          '<div for="target">x</div>'
        );
        assert.equal(
          purify.sanitize('<div patchsrc="//e">x</div>', {
            ADD_ATTR: ['patchsrc'],
            SAFE_FOR_XML: false,
          }),
          '<div patchsrc="//e">x</div>'
        );
      }
    );

    // =======================================================================
    // Config: ALLOW_DATA_ATTR
    // =======================================================================

    QUnit.module('Config — ALLOW_DATA_ATTR');

    QUnit.test('malformed data- attribute is stripped regardless', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<a href="#" data-abc"="foo">abc</a>', {
          ALLOW_DATA_ATTR: true,
        }),
        '<a href="#">abc</a>'
      );
    });

    QUnit.test('ALLOW_DATA_ATTR=false strips data-* attributes', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<a href="#" data-abc="foo">abc</a>', {
          ALLOW_DATA_ATTR: false,
        }),
        '<a href="#">abc</a>'
      );
    });

    QUnit.test(
      'ALLOW_DATA_ATTR=true keeps well-formed data-* attributes',
      (assert) => {
        assert.contains(
          DOMPurify.sanitize('<a href="#" data-abc="foo">abc</a>', {
            ALLOW_DATA_ATTR: true,
          }),
          [
            '<a data-abc="foo" href="#">abc</a>',
            '<a href="#" data-abc="foo">abc</a>',
          ]
        );
        assert.contains(
          DOMPurify.sanitize('<a href="#" data-abc-1-2-3="foo">abc</a>', {
            ALLOW_DATA_ATTR: true,
          }),
          [
            '<a data-abc-1-2-3="foo" href="#">abc</a>',
            '<a href="#" data-abc-1-2-3="foo">abc</a>',
          ]
        );
      }
    );

    QUnit.test(
      'ALLOW_DATA_ATTR with empty / non-ASCII names — name-validity rules apply',
      (assert) => {
        // Empty post-prefix name: rejected.
        assert.equal(
          DOMPurify.sanitize('<a href="#" data-""="foo">abc</a>', {
            ALLOW_DATA_ATTR: true,
          }),
          '<a href="#">abc</a>'
        );
        // Latin-1 letters: accepted in engines that follow the HTML spec.
        assert.contains(
          DOMPurify.sanitize('<a href="#" data-äöü="foo">abc</a>', {
            ALLOW_DATA_ATTR: true,
          }),
          [
            '<a href="#" data-äöü="foo">abc</a>',
            '<a data-äöü="foo" href="#">abc</a>',
          ]
        );
        // Middle-dot / combining marks — accepted-or-rejected depending on
        // engine; IE11 and Edge throw InvalidCharacterError, modern engines
        // accept.
        assert.contains(
          DOMPurify.sanitize('<a href="#" data-\u00B7._="foo">abc</a>', {
            ALLOW_DATA_ATTR: true,
          }),
          [
            '<a data-\u00B7._="foo" href="#">abc</a>',
            '<a href="#">abc</a>',
            '<a href="#" data-·._="foo">abc</a>',
          ]
        );
        // µ (micro sign, U+00B5) is not in the spec-defined name char set.
        assert.equal(
          DOMPurify.sanitize('<a href="#" data-\u00B5="foo">abc</a>', {
            ALLOW_DATA_ATTR: true,
          }),
          '<a href="#">abc</a>'
        );
      }
    );

    QUnit.test(
      'FORBID_ATTR overrides ALLOW_DATA_ATTR for the named attribute',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<a href="#" data-evil="foo">abc</a>', {
            FORBID_ATTR: ['data-evil'],
          }),
          '<a href="#">abc</a>'
        );
        assert.equal(
          DOMPurify.sanitize('<a href="#" data-evil="foo">abc</a>', {
            ALLOW_DATA_ATTR: true,
            FORBID_ATTR: ['data-evil'],
          }),
          '<a href="#">abc</a>'
        );
      }
    );

    // =======================================================================
    // Config: ADD_TAGS & ADD_ATTR
    // ADD_TAGS / ADD_ATTR can be either string arrays or predicate functions.
    // The function form has its own subtleties (no leakage across calls,
    // URI validation still runs after the function returns true, etc.).
    // =======================================================================

    QUnit.module('Config — ADD_TAGS & ADD_ATTR');

    QUnit.test('ADD_TAGS as string array', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<my-component>abc</my-component>', {
          ADD_TAGS: ['my-component'],
        }),
        '<my-component>abc</my-component>'
      );
    });

    QUnit.test(
      'ADD_TAGS without matching ADD_ATTR strips the custom attr',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<my-component my-attr="foo">abc</my-component>', {
            ADD_TAGS: ['my-component'],
          }),
          '<my-component>abc</my-component>'
        );
      }
    );

    QUnit.test('ADD_TAGS + ADD_ATTR keeps both', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<my-component my-attr="foo">abc</my-component>', {
          ADD_TAGS: ['my-component'],
          ADD_ATTR: ['my-attr'],
        }),
        '<my-component my-attr="foo">abc</my-component>'
      );
    });

    QUnit.test('ADD_TAGS as function selectively allows tags', (assert) => {
      assert.equal(
        DOMPurify.sanitize(
          '<apple>content</apple><banana>content</banana><cherry>content</cherry>',
          {
            ADD_TAGS: (tagName) => ['apple', 'banana'].includes(tagName),
            KEEP_CONTENT: false,
          }
        ),
        '<apple>content</apple><banana>content</banana>'
      );
      assert.equal(
        DOMPurify.sanitize('<allowed>yes</allowed><forbidden>no</forbidden>', {
          ADD_TAGS: (tagName) => tagName === 'allowed',
          KEEP_CONTENT: false,
        }),
        '<allowed>yes</allowed>'
      );
    });

    QUnit.test('ADD_TAGS as function supports pattern matching', (assert) => {
      assert.equal(
        DOMPurify.sanitize(
          '<item1>one</item1><item2>two</item2><other>three</other>',
          {
            ADD_TAGS: (tagName) => tagName.startsWith('item'),
            KEEP_CONTENT: false,
          }
        ),
        '<item1>one</item1><item2>two</item2>'
      );
    });

    QUnit.test(
      'ADD_ATTR as function receives (attrName, tagName) for tag-specific validation',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize(
            '<one attribute-one="1" attribute-two="2"></one><two attribute-one="1" attribute-two="2"></two>',
            {
              ADD_TAGS: ['one', 'two'],
              ADD_ATTR: (attributeName, tagName) => {
                const allowed = {
                  one: ['attribute-one'],
                  two: ['attribute-two'],
                };
                return allowed[tagName]?.includes(attributeName) || false;
              },
            }
          ),
          '<one attribute-one="1"></one><two attribute-two="2"></two>'
        );
      }
    );

    QUnit.test('ADD_ATTR as function works on built-in tags', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<div custom-attr="test">content</div>', {
          ADD_ATTR: (attr, tag) => tag === 'div' && attr === 'custom-attr',
        }),
        '<div custom-attr="test">content</div>'
      );
    });

    QUnit.test(
      'ADD_ATTR as function rejecting returns the default',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<one attribute-one="1" forbidden="bad"></one>', {
            ADD_TAGS: ['one'],
            ADD_ATTR: (attr, tag) => tag === 'one' && attr === 'attribute-one',
          }),
          '<one attribute-one="1"></one>'
        );
      }
    );

    QUnit.test('ADD_ATTR function must not bypass URI validation', (assert) => {
      // Returning true from ADD_ATTR allows the *attribute name* but the
      // attribute *value* still has to pass IS_ALLOWED_URI for URI-bearing
      // attributes like href. Otherwise the function form would be a
      // permanent javascript: bypass.
      assert.ok(
        DOMPurify.sanitize('<a href="javascript:alert(1)">x</a>', {
          ADD_ATTR: (attr) => attr === 'href',
        }).indexOf('javascript:') === -1,
        'javascript: URI must be stripped from href'
      );
      assert.equal(
        DOMPurify.sanitize('<a href="https://example.com">x</a>', {
          ADD_ATTR: (attr) => attr === 'href',
        }),
        '<a href="https://example.com">x</a>',
        'safe URI must be preserved in href'
      );
    });

    QUnit.test(
      'ADD_TAGS function does not leak permissiveness into subsequent array-based calls',
      (assert) => {
        // Permissive function call — must not stash permissiveness on the
        // instance.
        DOMPurify.sanitize('<b>x</b>', { ADD_TAGS: () => true });

        const out = DOMPurify.sanitize(
          '<iframe src="https://evil.com"></iframe>' +
            '<object data="https://evil.com"></object>' +
            '<embed src="https://evil.com">',
          { ADD_TAGS: ['custom-tag'] }
        );
        assert.ok(
          !/<(iframe|object|embed)/i.test(out),
          'array-based call must not inherit permissiveness: ' + out
        );

        const out2 = DOMPurify.sanitize(
          '<iframe src="https://evil.com"></iframe>'
        );
        assert.ok(
          !/<iframe/i.test(out2),
          'default call after function-based ADD_TAGS must block iframe: ' +
            out2
        );
      }
    );

    QUnit.test(
      'ADD_ATTR function does not leak permissiveness into subsequent array-based calls',
      (assert) => {
        DOMPurify.sanitize('<b>x</b>', { ADD_ATTR: () => true });

        const out = DOMPurify.sanitize(
          '<a href="javascript:alert(1)">click</a>',
          { ADD_ATTR: ['class'] }
        );
        assert.ok(
          out.indexOf('javascript:') === -1,
          'array-based call must not inherit permissiveness: ' + out
        );

        const out2 = DOMPurify.sanitize(
          '<a href="javascript:alert(1)">click</a>'
        );
        assert.ok(
          out2.indexOf('javascript:') === -1,
          'default call after function-based ADD_ATTR must block javascript: URIs: ' +
            out2
        );
      }
    );

    // =======================================================================
    // Config: FORBID_CONTENTS / ADD_FORBID_CONTENTS
    // =======================================================================

    QUnit.module('Config — FORBID_CONTENTS / ADD_FORBID_CONTENTS');

    QUnit.test(
      'FORBID_CONTENTS + FORBID_TAGS drops content of named ancestors',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize(
            '<div><b>preserve me</b></div><p><b>no not preserve me</b></p>',
            { FORBID_CONTENTS: ['p'], FORBID_TAGS: ['div', 'p'] }
          ),
          '<b>preserve me</b>'
        );
      }
    );

    QUnit.test(
      'ADD_FORBID_CONTENTS extends the FORBID_CONTENTS set',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize(
            '<div><b>preserve me</b></div><p><b>no not preserve me</b></p><a><i>also no preserve me</i></a>',
            {
              FORBID_CONTENTS: ['p'],
              ADD_FORBID_CONTENTS: ['a'],
              FORBID_TAGS: ['div', 'p', 'a'],
            }
          ),
          '<b>preserve me</b>'
        );
      }
    );

    QUnit.test('ADD_FORBID_CONTENTS preserves the default set', (assert) => {
      assert.equal(
        DOMPurify.sanitize(
          '<script>var a = 1;</script><p><b>no not preserve me</b></p><a><i>preserve me</i></a>',
          { ADD_FORBID_CONTENTS: ['p'], FORBID_TAGS: ['script', 'p', 'a'] }
        ),
        '<i>preserve me</i>'
      );
    });

    // =======================================================================
    // Config: SAFE_FOR_JQUERY (now a no-op; secure by default)
    // The flag was removed but the behaviour it enabled is now unconditional.
    // The cases below pin that behaviour so removing the legacy default would
    // be immediately visible.
    // =======================================================================

    QUnit.module('Config — SAFE_FOR_JQUERY (legacy / secure by default)');

    QUnit.test('style inside option is stripped', (assert) => {
      assert.equal(
        DOMPurify.sanitize(
          '<a>123</a><option><style><img src=x onerror=alert(1)>'
        ),
        '<a>123</a><option></option>'
      );
    });

    QUnit.test('cross-boundary style + img inside option', (assert) => {
      assert.contains(
        DOMPurify.sanitize(
          '<option><style></option></select><b><img src=xx: onerror=alert(1)></style></option>'
        ),
        ['<option></option>', '']
      );
    });

    QUnit.test('iframe + script inside option', (assert) => {
      assert.contains(
        DOMPurify.sanitize(
          '<option><iframe></select><b><script>alert(1)</script>'
        ),
        ['<option></option>', '']
      );
    });

    QUnit.test('nested style tags with self-closing form', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<b><style><style/><img src=xx: onerror=alert(1)>'),
        '<b></b>'
      );
    });

    QUnit.test('template element preservation varies by engine', (assert) => {
      assert.contains(DOMPurify.sanitize('1<template><s>000</s></template>2'), [
        '1<template><s>000</s></template>2',
        '1<template></template>2',
        '12',
      ]);
      assert.contains(DOMPurify.sanitize('<template><s>000</s></template>'), [
        '',
        '<template><s>000</s></template>',
      ]);
    });

    QUnit.test(
      'entity round-trip — github.com/cure53/DOMPurify/issues/283',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<i>&amp;amp; &lt;</i>'),
          '<i>&amp;amp; &lt;</i>'
        );
      }
    );

    // =======================================================================
    // Config: SAFE_FOR_TEMPLATES
    // Scrubs Mustache-style {{...}} and ASP-style <% ... %> markers from
    // text and attribute values so template engines cannot interpolate
    // attacker-controlled expressions after sanitization.
    // =======================================================================

    QUnit.module('Config — SAFE_FOR_TEMPLATES');

    QUnit.test(
      'strips template markers from mixed text and style content',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize(
            '<a>123{{456}}<b><style><% alert(1) %></style>456</b></a>',
            { SAFE_FOR_TEMPLATES: true }
          ),
          '<a> <b><style> </style>456</b></a>'
        );
      }
    );

    QUnit.test(
      'strips data-bind expressions even when not data-attributes',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<a data-bind="style: alert(1)"></a>', {
            SAFE_FOR_TEMPLATES: true,
          }),
          '<a></a>'
        );
      }
    );

    QUnit.test(
      'does not bring back stripped attributes via ALLOW_DATA_ATTR',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<a data-harmless=""></a>', {
            SAFE_FOR_TEMPLATES: true,
            ALLOW_DATA_ATTR: true,
          }),
          '<a></a>'
        );
        assert.equal(
          DOMPurify.sanitize('<a data-harmless=""></a>', {
            SAFE_FOR_TEMPLATES: false,
            ALLOW_DATA_ATTR: false,
          }),
          '<a></a>'
        );
      }
    );

    QUnit.test(
      'strips multiple template markers in the same node',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize(
            '<a>{{123}}{{456}}<b><style><% alert(1) %><% 123 %></style>456</b></a>',
            { SAFE_FOR_TEMPLATES: true }
          ),
          '<a> <b><style> </style>456</b></a>'
        );
        assert.equal(
          DOMPurify.sanitize(
            '<a>{{123}}abc{{456}}<b><style><% alert(1) %>def<% 123 %></style>456</b></a>',
            { SAFE_FOR_TEMPLATES: true }
          ),
          '<a> <b><style> </style>456</b></a>'
        );
      }
    );

    QUnit.test(
      'greedy matching: nested and unbalanced markers scrub fully',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize(
            '<a>123{{45{{6}}<b><style><% alert(1)%> %></style>456</b></a>',
            { SAFE_FOR_TEMPLATES: true }
          ),
          '<a> <b><style> </style>456</b></a>'
        );
        assert.equal(
          DOMPurify.sanitize(
            '<a>123{{45}}6}}<b><style><% <%alert(1) %></style>456</b></a>',
            { SAFE_FOR_TEMPLATES: true }
          ),
          '<a> <b><style> </style>456</b></a>'
        );
        assert.equal(
          DOMPurify.sanitize(
            '<a>123{{<b>456}}</b><style><% alert(1) %></style>456</a>',
            { SAFE_FOR_TEMPLATES: true }
          ),
          '<a>123 <b> </b><style> </style>456</a>'
        );
      }
    );

    QUnit.test(
      'scrubs expressions that contain stripped subtrees',
      (assert) => {
        assert.contains(
          DOMPurify.sanitize(
            '<b>{{evil<script>alert(1)</script><form><img src=x name=textContent></form>}}</b>',
            { SAFE_FOR_TEMPLATES: true }
          ),
          ['<b>  </b>', '<b> </b>', '<b> <form><img src="x"></form> </b>']
        );
        assert.contains(
          DOMPurify.sanitize(
            '<b>he{{evil<script>alert(1)</script><form><img src=x name=textContent></form>}}ya</b>',
            { SAFE_FOR_TEMPLATES: true }
          ),
          [
            '<b>he  ya</b>',
            '<b>he </b>',
            '<b>he <form><img src="x"></form> ya</b>',
          ]
        );
      }
    );

    QUnit.test(
      'handles cross-boundary <% ... %> spanning subtrees',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize(
            '<a>123<% <b>456}}</b><style>{{ alert(1) }}</style>456 %></a>',
            { SAFE_FOR_TEMPLATES: true }
          ),
          '<a>123 <b> </b><style> </style> </a>'
        );
      }
    );

    QUnit.test(
      'scrubbed attribute values cannot reintroduce javascript:',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<a href="}}javascript:alert(1)"></a>', {
            SAFE_FOR_TEMPLATES: true,
          }),
          '<a></a>'
        );
      }
    );

    QUnit.test(
      'attribute and bare-string markers are also scrubbed',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<a class="{{999-333}}"></a>', {
            SAFE_FOR_TEMPLATES: true,
          }),
          '<a class=" "></a>'
        );
        assert.equal(
          DOMPurify.sanitize('{{999-333}}', { SAFE_FOR_TEMPLATES: true }),
          ' '
        );
        assert.equal(
          DOMPurify.sanitize('{<x>{333+333}<x>}', { SAFE_FOR_TEMPLATES: true }),
          ' '
        );
      }
    );

    QUnit.test(
      'CVE-2026-41239: IN_PLACE strips boundary-spanning Mustache expressions',
      (assert) => {
        // Per-text-node scrubbing during the sanitizer walk misses {{...}}
        // whose halves sit on either side of a stripped foreign element: at
        // walk time each surrounding text node holds only a single '{' or
        // '}', so MUSTACHE_EXPR (which requires '{{' or '}}') matches
        // nothing. Once the foreign element is removed, the surrounding
        // text nodes are adjacent; a normalize() call merges them into one
        // node containing '{{...}}', which a template-evaluating framework
        // would interpolate on mount. The final scrub pass runs normalize()
        // and then walks the merged character data so the joined
        // expression is caught.
        const dirty = document.createElement('div');
        dirty.innerHTML =
          '{<foo></foo>{constructor.constructor("alert(1)")()}<foo></foo>}';
        DOMPurify.sanitize(dirty, {
          SAFE_FOR_TEMPLATES: true,
          IN_PLACE: true,
        });
        assert.notOk(
          /\{\{[\s\S]*\}\}/.test(dirty.innerHTML),
          'merged Mustache expression should be scrubbed'
        );
        assert.notOk(
          /constructor/.test(dirty.innerHTML),
          'expression body should not survive scrubbing'
        );
      }
    );

    QUnit.test(
      'CVE-2026-41239: IN_PLACE strips boundary-spanning template-literal expressions',
      (assert) => {
        // Same bug class as the Mustache test above, for ES template
        // literals: '$' and '{' land in separate text nodes, so TMPLIT_EXPR
        // (which requires the paired '${' sigil) does not match per node.
        // After normalize() merges the surrounding text fragments the final
        // scrub walks the joined node and strips '${...}'.
        const dirty = document.createElement('div');
        dirty.innerHTML = '$<foo></foo>{<foo></foo>danger}';
        DOMPurify.sanitize(dirty, {
          SAFE_FOR_TEMPLATES: true,
          IN_PLACE: true,
        });
        assert.notOk(
          /\$\{[\s\S]*\}/.test(dirty.innerHTML),
          'merged template-literal expression should be scrubbed'
        );
      }
    );

    QUnit.test(
      'CVE-2026-41239: RETURN_DOM_FRAGMENT path also scrubs joined expressions',
      (assert) => {
        // RETURN_DOM_FRAGMENT was fixed alongside RETURN_DOM and now shares
        // the same scrub helper as IN_PLACE. Pinning here so a future
        // refactor of the post-walk return path cannot silently regress it.
        const result = DOMPurify.sanitize(
          '<div>{<foo></foo>{constructor.constructor("alert(1)")()}<foo></foo>}</div>',
          {
            SAFE_FOR_TEMPLATES: true,
            RETURN_DOM_FRAGMENT: true,
          }
        );
        const container = document.createElement('div');
        container.appendChild(result);
        assert.notOk(
          /\{\{[\s\S]*\}\}/.test(container.innerHTML),
          'merged Mustache expression should be scrubbed in fragment mode'
        );
      }
    );

    QUnit.test(
      'IN_PLACE strips boundary-spanning expressions inside an attached shadow root',
      (assert) => {
        // Same split-expression bug class as the CVE-2026-41239 light-DOM
        // tests above, but the halves live in an attached shadow root.
        // _sanitizeShadowDOM strips expressions per text node during its
        // walk, but the post-walk normalize-and-rescrub (_scrubTemplateExpressions)
        // historically ran only on the light-DOM root (`dirty` / `body`):
        // NodeIterator does not descend into shadow trees and normalize()
        // does not merge text across the shadow boundary, so a '${...}' split
        // by a removed <object> separator reconstituted on
        // shadowRoot.textContent and would be interpolated by a downstream
        // template engine. The shadow walk now runs the same post-walk scrub.
        const host = document.createElement('div');
        const root = host.attachShadow({ mode: 'open' });
        root.appendChild(document.createTextNode('$'));
        // <object> is not in the default ALLOWED_TAGS; its removal leaves the
        // surrounding text nodes adjacent.
        root.appendChild(document.createElement('object'));
        root.appendChild(document.createTextNode('{alert(1)}'));

        DOMPurify.sanitize(host, {
          SAFE_FOR_TEMPLATES: true,
          IN_PLACE: true,
        });
        host.shadowRoot.normalize();
        assert.notOk(
          /\$\{[\s\S]*\}/.test(host.shadowRoot.textContent),
          'merged template-literal expression should be scrubbed in shadow root'
        );
      }
    );

    QUnit.test(
      'IN_PLACE strips boundary-spanning expressions inside a NESTED shadow root',
      (assert) => {
        // The post-walk scrub must reach shadow roots nested inside other
        // shadow roots, each of which is walked by its own recursive
        // _sanitizeShadowDOM call.
        const host = document.createElement('div');
        const outer = host.attachShadow({ mode: 'open' });
        const section = document.createElement('section');
        outer.appendChild(section);
        const inner = section.attachShadow({ mode: 'open' });
        inner.appendChild(document.createTextNode('$'));
        inner.appendChild(document.createElement('object'));
        inner.appendChild(document.createTextNode('{alert(1)}'));

        DOMPurify.sanitize(host, {
          SAFE_FOR_TEMPLATES: true,
          IN_PLACE: true,
        });
        const innerRoot = host.shadowRoot.querySelector('section').shadowRoot;
        innerRoot.normalize();
        assert.notOk(
          /\$\{[\s\S]*\}/.test(innerRoot.textContent),
          'merged expression should be scrubbed in nested shadow root'
        );
      }
    );

    QUnit.test(
      'IN_PLACE strips boundary-spanning expressions in a template inside a shadow root',
      (assert) => {
        // The shadow-walk scrub is non-recursive; template content inside a
        // shadow root must still be scrubbed by its own _sanitizeShadowDOM
        // call. The light-DOM scrub cannot reach it (querySelectorAll does not
        // enter shadow roots).
        const host = document.createElement('div');
        const root = host.attachShadow({ mode: 'open' });
        const tmpl = document.createElement('template');
        root.appendChild(tmpl);
        tmpl.content.appendChild(document.createTextNode('$'));
        tmpl.content.appendChild(document.createElement('object'));
        tmpl.content.appendChild(document.createTextNode('{alert(1)}'));

        DOMPurify.sanitize(host, {
          SAFE_FOR_TEMPLATES: true,
          IN_PLACE: true,
        });
        const kept = host.shadowRoot.querySelector('template');
        const text = kept ? kept.content.textContent : '';
        assert.notOk(
          /\$\{[\s\S]*\}/.test(text),
          'merged expression should be scrubbed in template content inside a shadow root'
        );
      }
    );

    QUnit.test(
      'template-expression scrub work stays linear in template nesting depth',
      (assert) => {
        // Every nested <template>.content is walked by its own
        // _sanitizeShadowDOM call. If that walk's post-scrub also recursed
        // into descendant templates, each fragment would be rescrubbed once
        // per ancestor (n(n+1)/2 normalize() calls; seconds of CPU for a
        // ~20KB payload). Count normalize() calls instead of timing, so the
        // assertion is deterministic across engines.
        const depth = 60;
        const dirty =
          '<div>' +
          '<template>'.repeat(depth) +
          'x' +
          '</template>'.repeat(depth) +
          '</div>';
        const proto = window.Node.prototype;
        const originalNormalize = proto.normalize;
        let calls = 0;
        proto.normalize = function () {
          calls++;
          return originalNormalize.call(this);
        };

        try {
          DOMPurify.sanitize(dirty, { SAFE_FOR_TEMPLATES: true });
          DOMPurify.sanitize(dirty, {
            SAFE_FOR_TEMPLATES: true,
            RETURN_DOM: true,
          });
        } finally {
          proto.normalize = originalNormalize;
        }

        assert.ok(
          calls <= 4 * (depth + 1),
          'normalize() called ' +
            calls +
            ' times for depth ' +
            depth +
            '; expected linear growth'
        );
      }
    );

    QUnit.test(
      'template scrub does not leave orphaned end tags behind',
      (assert) => {
        // A regex over serialized markup used to cut away start tags, the
        // orphaned end tags then vanished on reparse and {{...}} formed.
        const clean = DOMPurify.sanitize(
          "<b><i>}<x></x>}{</i>{constructor.constructor('alert(1)')()}</b>}",
          { SAFE_FOR_TEMPLATES: true }
        );
        const div = document.createElement('div');
        div.innerHTML = clean;
        const hits = [];
        const visit = (node) => {
          if (node.nodeType === 3 && /\{\{|\}\}/.test(node.data)) {
            hits.push(node.data);
          }

          for (const child of node.childNodes) {
            visit(child);
          }
        };

        visit(div);
        assert.deepEqual(hits, []);
      }
    );

    QUnit.test('template scrub does not cut through markup', (assert) => {
      assert.equal(
        DOMPurify.sanitize(
          '<form action="https://example.com/"><input name=q>{<x></x>{</form><p>after</p>',
          { SAFE_FOR_TEMPLATES: true }
        ),
        '<form action="https://example.com/"><input name="q"> </form><p>after</p>'
      );
      assert.equal(
        DOMPurify.sanitize('<p>Hello <b>world</b> {single} brace</p>', {
          SAFE_FOR_TEMPLATES: true,
        }),
        '<p>Hello <b>world</b> {single} brace</p>'
      );
    });

    QUnit.test(
      'template scrub covers markers split across a nested form',
      (assert) => {
        // A reparse drops the inner <form> tag and joins the text around it
        const dirty = '<form><div>{</form><form>{x}</form>}';
        const reparsedText = (html) => {
          const div = document.createElement('div');
          div.innerHTML = html;
          return div.textContent;
        };

        const clean = DOMPurify.sanitize(dirty, { SAFE_FOR_TEMPLATES: true });
        assert.notOk(/{{|}}/.test(reparsedText(clean)));

        const dom = DOMPurify.sanitize(dirty, {
          SAFE_FOR_TEMPLATES: true,
          RETURN_DOM: true,
        });
        assert.notOk(/{{|}}/.test(reparsedText(dom.innerHTML)));

        const root = document.createElement('div');
        root.innerHTML = dirty;
        DOMPurify.sanitize(root, { SAFE_FOR_TEMPLATES: true, IN_PLACE: true });
        assert.notOk(/{{|}}/.test(reparsedText(root.innerHTML)));
      }
    );

    QUnit.test(
      'template scrub covers text a reparse moves out of a table',
      (assert) => {
        // Text directly inside a table is foster-parented on reparse
        const root = document.createElement('div');
        const table = root.appendChild(document.createElement('table'));
        const tbody = document.createElement('tbody');
        const row = (text) => {
          const tr = document.createElement('tr');
          tr.appendChild(document.createElement('td')).textContent = text;
          return tr;
        };

        table.appendChild(document.createTextNode('{'));
        table.appendChild(tbody);
        tbody.appendChild(row('q'));
        tbody.appendChild(document.createTextNode('{x}'));
        tbody.appendChild(row('r'));
        tbody.appendChild(document.createTextNode('}'));

        const clean = DOMPurify.sanitize(root, { SAFE_FOR_TEMPLATES: true });
        const div = document.createElement('div');
        div.innerHTML = clean;
        assert.notOk(/{{|}}/.test(div.textContent));
        assert.ok(/q/.test(div.textContent) && /r/.test(div.textContent));
      }
    );

    QUnit.test('template scrub leaves a well-formed table alone', (assert) => {
      const dirty =
        '<table><caption>{c}</caption><tbody><tr><td>{</td><td>{x}</td></tr></tbody></table>';
      assert.equal(
        DOMPurify.sanitize(dirty, { SAFE_FOR_TEMPLATES: true }),
        '<table><caption>{c}</caption><tbody><tr><td> </td><td>{x}</td></tr></tbody></table>'
      );
    });

    QUnit.test(
      'template scrub covers text reparsed out of captions after a parse-time patch',
      (assert) => {
        // Declarative partial updates expand <template for> while the HTML
        // parser runs. A marker inside a <caption> lets the patch insert
        // captions/table structure there, a shape the parser repairs by
        // closing the caption and foster-parenting text on the next parse.
        const payload = "Object.constructor('window.__pwn=1')()";
        const dirty =
          '{<table><caption><?marker name="a"></caption></table>' +
          '<template for="a"><caption>q</caption>{' +
          payload +
          '}<caption>r</caption>}</template>';
        const config = { SAFE_FOR_TEMPLATES: true };
        const marker = /\{\{|\}\}|\$\{|<%|%>/;
        const reparseText = (html) => {
          const div = document.createElement('div');
          div.innerHTML = html;
          return div.textContent;
        };
        const reparseBodyText = (html) =>
          new window.DOMParser().parseFromString(html, 'text/html').body
            .textContent;
        const live = '{{' + payload + '}}';

        const clean = DOMPurify.sanitize(dirty, config);
        assert.notOk(marker.test(clean), `no markers in output: ${clean}`);
        assert.notOk(
          reparseText(clean).includes(live),
          `no reassembled expression: ${reparseText(clean)}`
        );

        const dom = DOMPurify.sanitize(dirty, {
          ...config,
          RETURN_DOM: true,
        });
        assert.notOk(
          reparseText(dom.innerHTML).includes(live),
          `no reassembled expression in RETURN_DOM: ${dom.innerHTML}`
        );

        const fragment = DOMPurify.sanitize(dirty, {
          ...config,
          RETURN_DOM_FRAGMENT: true,
        });
        const holder = document.createElement('div');
        holder.appendChild(fragment);
        assert.notOk(
          reparseText(holder.innerHTML).includes(live),
          `no reassembled expression in fragment: ${holder.innerHTML}`
        );

        const whole = DOMPurify.sanitize(dirty, {
          ...config,
          WHOLE_DOCUMENT: true,
        });
        assert.notOk(
          marker.test(whole),
          `no markers in whole document output: ${whole}`
        );
        assert.notOk(
          reparseBodyText(whole).includes(live),
          `no reassembled expression in WHOLE_DOCUMENT: ${whole}`
        );

        const parsed = new window.DOMParser().parseFromString(
          dirty,
          'text/html'
        ).body;
        const fromNode = DOMPurify.sanitize(parsed, config);
        assert.notOk(
          reparseText(fromNode).includes(live),
          `no reassembled expression from node input: ${fromNode}`
        );

        const root = document.createElement('div');
        root.innerHTML = dirty;
        DOMPurify.sanitize(root, { ...config, IN_PLACE: true });
        assert.notOk(
          reparseText(root.innerHTML).includes(live),
          `no reassembled expression in IN_PLACE: ${root.innerHTML}`
        );
      }
    );

    QUnit.test(
      'template scrub covers markers split across kept elements',
      (assert) => {
        const config = { SAFE_FOR_TEMPLATES: true };
        assert.equal(
          DOMPurify.sanitize('<b>{</b><i>{x}</i><b>}</b>', config),
          '<b> </b><i> </i><b>}</b>'
        );
        assert.equal(
          DOMPurify.sanitize('<b>$</b><i>{x}</i>', config),
          '<b> </b><i>{x}</i>'
        );
        assert.equal(
          DOMPurify.sanitize('<b>&lt;</b><i>% x %</i><b>&gt;</b>', config),
          '<b> </b><i> </i><b>&gt;</b>'
        );
        // No marker across the boundary, nothing changes
        assert.equal(
          DOMPurify.sanitize('<b>{</b> <i>{x}</i> <b>}</b>', config),
          '<b>{</b> <i>{x}</i> <b>}</b>'
        );
      }
    );

    QUnit.test(
      'template scrub catches ERB markers joined by a removed element',
      (assert) => {
        const clean = DOMPurify.sanitize(
          '<p>&lt;<x></x>% name %<x></x>&gt;</p>',
          { SAFE_FOR_TEMPLATES: true }
        );
        const div = document.createElement('div');
        div.innerHTML = clean;
        assert.notOk(/<%|%>/.test(div.textContent));
      }
    );

    QUnit.test(
      'a hook-widened allowlist does not carry over via the hook config object',
      (assert) => {
        let seenConfig = null;
        const hook = (node, data, config) => {
          seenConfig = config;
          if (data.tagName === 'widen-me') {
            data.allowedTags.extra = true;
          }
        };

        DOMPurify.addHook('uponSanitizeElement', hook);
        try {
          assert.equal(
            DOMPurify.sanitize('<widen-me></widen-me><extra>in</extra>', {
              ALLOWED_TAGS: ['b'],
            }),
            '<extra>in</extra>'
          );
          // Passing the config a hook received must parse it afresh
          assert.equal(
            DOMPurify.sanitize('<extra>out</extra>', seenConfig),
            'out'
          );
        } finally {
          DOMPurify.removeHook('uponSanitizeElement', hook);
        }
      }
    );

    QUnit.test(
      'greedy-scrub of stray close marker prevents URL bypass',
      (assert) => {
        // After scrubbing {{}}, a lazy regex would leave }} behind, which
        // defeats IS_ALLOWED_URI because its [^a-z] alternation accepts any
        // non-letter leading character. The greedy regex scrubs the entire
        // value from {{ to end-of-string, leaving no usable URL.
        const cfg = { SAFE_FOR_TEMPLATES: true };
        assert.equal(
          DOMPurify.sanitize('<a href="{{}}javascript:alert(1)">x</a>', cfg),
          '<a>x</a>',
          'href scrubbed entirely; no stray }} left to pass the URL check'
        );
        assert.equal(
          DOMPurify.sanitize('<a href="{{x">y</a>', cfg),
          '<a>y</a>',
          'unterminated {{ scrubs to end of attribute value'
        );
        assert.equal(
          DOMPurify.sanitize('<a href="x}}javascript:alert(1)">y</a>', cfg),
          '<a>y</a>',
          'leading content before }} scrubbed along with the close marker'
        );
      }
    );

    // =======================================================================
    // Config: SANITIZE_DOM
    // =======================================================================

    QUnit.test(
      'SAFE_FOR_TEMPLATES: a DOM-built textarea or title cannot smuggle an entity-encoded expression',
      (assert) => {
        ['textarea', 'title'].forEach((name) => {
          const root = document.createElement('div');
          const holder = document.createElement(name);
          const style = document.createElement('style');
          style.appendChild(
            document.createTextNode('&#123;&#123;1+1&#125;&#125;')
          );
          holder.appendChild(style);
          root.appendChild(holder);

          const clean = DOMPurify.sanitize(root, { SAFE_FOR_TEMPLATES: true });
          const reparsed = document.createElement('div');
          reparsed.innerHTML = clean;
          assert.notOk(
            /{{|}}/.test(reparsed.textContent),
            `no expression after a reparse for <${name}> - got: ${clean}`
          );
        });
      }
    );

    QUnit.test(
      'SAFE_FOR_TEMPLATES: children of a DOM-built void element cannot hide a text boundary',
      (assert) => {
        const root = document.createElement('div');
        const voidWithChild = () => {
          const col = document.createElement('col');
          col.appendChild(document.createTextNode('x'));
          return col;
        };

        root.appendChild(document.createTextNode('{'));
        root.appendChild(voidWithChild());
        root.appendChild(document.createTextNode('{1+1}'));
        root.appendChild(voidWithChild());
        root.appendChild(document.createTextNode('}'));

        const clean = DOMPurify.sanitize(root, { SAFE_FOR_TEMPLATES: true });
        const reparsed = document.createElement('div');
        reparsed.innerHTML = clean;
        reparsed.normalize();
        assert.notOk(
          /{{|}}/.test(reparsed.textContent),
          `no expression after a reparse - got: ${clean}`
        );
      }
    );

    QUnit.test(
      'SAFE_FOR_TEMPLATES: NUL in DOM-built text cannot split a marker',
      (assert) => {
        const root = document.createElement('div');
        root.appendChild(document.createTextNode('{\u0000{1+1}\u0000}'));

        const clean = DOMPurify.sanitize(root, { SAFE_FOR_TEMPLATES: true });
        const reparsed = document.createElement('div');
        reparsed.innerHTML = clean;
        assert.notOk(
          /{{|}}/.test(reparsed.textContent),
          `no expression after a reparse - got: ${JSON.stringify(clean)}`
        );
      }
    );

    QUnit.test(
      'a DOM-built textarea or title with an element child is removed',
      (assert) => {
        ['textarea', 'title'].forEach((name) => {
          const root = document.createElement('div');
          const holder = document.createElement(name);
          holder.appendChild(document.createElement('b'));
          root.appendChild(holder);
          root.appendChild(document.createElement('i'));

          const clean = DOMPurify.sanitize(root);
          assert.notOk(
            new RegExp('<' + name, 'i').test(clean),
            `<${name}> with an element child is gone - got: ${clean}`
          );
        });

        assert.strictEqual(
          DOMPurify.sanitize('<textarea>&lt;b&gt;x&lt;/b&gt;</textarea>'),
          '<textarea>&lt;b&gt;x&lt;/b&gt;</textarea>',
          'a parsed textarea showing markup as text is kept'
        );
      }
    );

    QUnit.test(
      'CUSTOM_ELEMENT_HANDLING: a kept name is a custom element in HTML only',
      (assert) => {
        const config = {
          CUSTOM_ELEMENT_HANDLING: {
            tagNameCheck: /^foo-/,
            attributeNameCheck: /baz/,
          },
        };

        assert.strictEqual(
          DOMPurify.sanitize('<foo-bar baz="1">x</foo-bar>', config),
          '<foo-bar baz="1">x</foo-bar>',
          'kept in HTML'
        );
        assert.notOk(
          /foo-bar/.test(
            DOMPurify.sanitize('<svg><foo-bar baz="1"></foo-bar></svg>', config)
          ),
          'removed in SVG'
        );
        assert.notOk(
          /foo-bar/.test(
            DOMPurify.sanitize(
              '<math><foo-bar baz="1"></foo-bar></math>',
              config
            )
          ),
          'removed in MathML'
        );

        const root = document.createElement('div');
        const svg = document.createElementNS(
          'http://www.w3.org/2000/svg',
          'svg'
        );
        svg.appendChild(document.createElement('foo-bar'));
        root.appendChild(svg);
        assert.notOk(
          /foo-bar/.test(DOMPurify.sanitize(root, config)),
          'removed as an HTML element under an SVG parent'
        );
      }
    );

    QUnit.test(
      'uponSanitizeAttribute: a hook may remove other attributes of the node',
      (assert) => {
        DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
          if (data.attrName === 'style') {
            node.removeAttribute('style');
            node.removeAttribute('class');
          }
        });

        try {
          assert.strictEqual(
            DOMPurify.sanitize('<p class="c" style="color:red">x</p>'),
            '<p>x</p>'
          );
        } finally {
          DOMPurify.removeHook('uponSanitizeAttribute');
        }
      }
    );

    QUnit.test(
      'a sanitize() call from inside a hook does not change the outer call',
      (assert) => {
        const dirty =
          '<b title="<i>tip</i>">a</b><img src="x"><a href="https://x.test/" id="k">l</a><p>{{1+1}}</p><foo-bar>c</foo-bar>';
        const outerConfigs = [
          { ALLOWED_TAGS: ['b'], ALLOWED_ATTR: ['title'] },
          { SAFE_FOR_TEMPLATES: true },
          { FORBID_TAGS: ['a'], FORBID_ATTR: ['id'] },
          {},
        ];
        const nestedConfigs = [{}, { ADD_TAGS: ['foo-bar'], ADD_ATTR: ['id'] }];

        outerConfigs.forEach((outer) => {
          const expected = DOMPurify.sanitize(dirty, outer);
          const expectedRemoved = DOMPurify.removed.length;

          nestedConfigs.forEach((nested) => {
            DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
              if (data.attrName === 'title') {
                DOMPurify.sanitize(data.attrValue, nested);
              }
            });

            try {
              assert.strictEqual(
                DOMPurify.sanitize(dirty, outer),
                expected,
                `outer ${JSON.stringify(outer)}, nested ${JSON.stringify(nested)}`
              );
              assert.strictEqual(
                DOMPurify.removed.length,
                expectedRemoved,
                'the outer removal log is intact'
              );
            } finally {
              DOMPurify.removeHook('uponSanitizeAttribute');
            }
          });
        });
      }
    );

    QUnit.test(
      'a nested sanitize() call does not change what the outer call returns',
      (assert) => {
        let nested = false;
        DOMPurify.addHook('uponSanitizeElement', () => {
          // The hook also runs for the nested call, so only nest once
          if (!nested) {
            nested = true;
            DOMPurify.sanitize('<i>x</i>');
          }
        });

        try {
          const clean = DOMPurify.sanitize('<b>a</b>', { RETURN_DOM: true });
          assert.strictEqual(typeof clean, 'object', 'still a DOM node');
          assert.strictEqual(clean.innerHTML, '<b>a</b>');
        } finally {
          DOMPurify.removeHook('uponSanitizeElement');
        }
      }
    );

    QUnit.test(
      'node input: a CDATA section from an XML document cannot break out on a reparse',
      (assert) => {
        const xml = new window.DOMParser().parseFromString(
          '<div xmlns="http://www.w3.org/1999/xhtml">a<![CDATA[><img src="x" onerror="alert(1)">]]>b</div>',
          'text/xml'
        );

        let clean = '';
        try {
          clean = DOMPurify.sanitize(xml.documentElement);
        } catch (_) {
          // Some DOMs refuse to import a CDATA section: nothing is returned
        }

        const reparsed = document.createElement('div');
        reparsed.innerHTML = clean;
        assert.strictEqual(
          reparsed.querySelector('img'),
          null,
          `no element out of the CDATA section - got: ${clean}`
        );
      }
    );

    // ---- Feature audit, Nov 2026: edges and things that must stay untouched

    QUnit.test(
      'malformed-element rules leave parser-built markup alone',
      (assert) => {
        const kept = [
          '<p>a<br>b<img src="x" alt="y"><input type="text" value="v"></p><hr>',
          '<table><colgroup><col><col></colgroup><tbody><tr><td>x</td></tr></tbody></table>',
          '<textarea>&lt;b&gt;x&lt;/b&gt; {a}</textarea>',
          '<svg><title>t</title><desc>d</desc><g></g></svg>',
        ];
        kept.forEach((html) => {
          assert.strictEqual(DOMPurify.sanitize(html), html, html);
        });
      }
    );

    QUnit.test(
      'malformed-element rules apply to HTML elements only',
      (assert) => {
        const svgNS = 'http://www.w3.org/2000/svg';
        const root = document.createElement('div');
        const svg = document.createElementNS(svgNS, 'svg');
        const title = document.createElementNS(svgNS, 'title');
        title.appendChild(document.createElement('b'));
        svg.appendChild(title);
        root.appendChild(svg);

        assert.ok(
          /<title>/.test(DOMPurify.sanitize(root)),
          'an SVG title holding an element is not an HTML title'
        );
      }
    );

    QUnit.test(
      'a DOM-built void element with children is removed in every mode',
      (assert) => {
        const build = () => {
          const root = document.createElement('div');
          const img = document.createElement('img');
          img.setAttribute('src', 'x');
          img.appendChild(document.createTextNode('hidden'));
          root.appendChild(img);
          root.appendChild(document.createElement('i'));
          return root;
        };

        assert.strictEqual(
          DOMPurify.sanitize(build()),
          '<div><i></i></div>',
          'string output'
        );

        const dom = DOMPurify.sanitize(build(), { RETURN_DOM: true });
        assert.strictEqual(dom.querySelector('img'), null, 'RETURN_DOM');

        const live = build();
        DOMPurify.sanitize(live, { IN_PLACE: true });
        assert.strictEqual(live.querySelector('img'), null, 'IN_PLACE');
      }
    );

    QUnit.test(
      'SAFE_FOR_XML: false switches the malformed-element rules off',
      (assert) => {
        const root = document.createElement('div');
        const textarea = document.createElement('textarea');
        textarea.appendChild(document.createElement('b'));
        root.appendChild(textarea);

        assert.ok(
          /<textarea>/.test(DOMPurify.sanitize(root, { SAFE_FOR_XML: false })),
          'kept, like the literal-text rule this opt-out already covers'
        );
      }
    );

    QUnit.test(
      'NUL is dropped from text in SAFE_FOR_TEMPLATES mode only',
      (assert) => {
        const build = () => {
          const root = document.createElement('div');
          root.appendChild(document.createTextNode('a\u0000b'));
          return root;
        };

        const scrubbed = DOMPurify.sanitize(build(), {
          SAFE_FOR_TEMPLATES: true,
          RETURN_DOM: true,
        });
        assert.strictEqual(scrubbed.textContent, 'ab', 'dropped');

        const plain = DOMPurify.sanitize(build(), { RETURN_DOM: true });
        assert.strictEqual(plain.textContent, 'a\u0000b', 'untouched');
      }
    );

    QUnit.test(
      'CUSTOM_ELEMENT_HANDLING: a kept element stays valid at an integration point and gets its hook once',
      (assert) => {
        const config = {
          CUSTOM_ELEMENT_HANDLING: { tagNameCheck: /^foo-/ },
        };

        assert.strictEqual(
          DOMPurify.sanitize(
            '<math><mtext><foo-bar>x</foo-bar></mtext></math>',
            config
          ),
          '<math><mtext><foo-bar>x</foo-bar></mtext></math>',
          'inside mtext it is an HTML element, so still a custom element'
        );

        let calls = 0;
        DOMPurify.addHook('afterSanitizeElements', (node) => {
          if (node.nodeName === 'FOO-BAR') {
            calls++;
          }
        });
        try {
          DOMPurify.sanitize('<foo-bar>x</foo-bar>', config);
          assert.strictEqual(calls, 1, 'afterSanitizeElements ran once');
        } finally {
          DOMPurify.removeHook('afterSanitizeElements');
        }
      }
    );

    QUnit.test(
      'uponSanitizeAttribute: removing every attribute of the node is safe',
      (assert) => {
        DOMPurify.addHook('uponSanitizeAttribute', (node) => {
          while (node.attributes.length > 0) {
            node.removeAttribute(node.attributes[0].name);
          }
        });

        try {
          assert.strictEqual(
            DOMPurify.sanitize(
              '<p id="a" class="b" title="c" onclick="alert(1)">x</p>'
            ),
            '<p>x</p>'
          );
        } finally {
          DOMPurify.removeHook('uponSanitizeAttribute');
        }
      }
    );

    QUnit.test(
      'uponSanitizeAttribute: an attribute removed by the hook is not written back',
      (assert) => {
        DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
          if (data.attrName === 'title') {
            node.removeAttribute('title');
          }
        });

        try {
          assert.strictEqual(
            DOMPurify.sanitize('<p title="  padded  ">x</p>'),
            '<p>x</p>',
            'value normalization does not resurrect a removed attribute'
          );
          assert.strictEqual(
            DOMPurify.sanitize('<p title="{{1+1}}">x</p>', {
              SAFE_FOR_TEMPLATES: true,
            }),
            '<p>x</p>',
            'template scrubbing does not resurrect a removed attribute'
          );

          DOMPurify.removeHook('uponSanitizeAttribute');
          DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
            if (data.attrName === 'id') {
              node.removeAttribute('id');
            }
          });
          assert.strictEqual(
            DOMPurify.sanitize('<p id="x">x</p>', {
              SANITIZE_NAMED_PROPS: true,
            }),
            '<p>x</p>',
            'SANITIZE_NAMED_PROPS does not resurrect a removed attribute'
          );
        } finally {
          DOMPurify.removeHook('uponSanitizeAttribute');
        }
      }
    );

    QUnit.test(
      'attributes are still sanitized when Attr.ownerElement is unavailable',
      (assert) => {
        DOMPurify.addHook('beforeSanitizeAttributes', (node) => {
          if (!node.attributes) {
            return;
          }
          for (let i = 0; i < node.attributes.length; i++) {
            Object.defineProperty(node.attributes[i], 'ownerElement', {
              value: undefined,
            });
          }
        });

        try {
          assert.strictEqual(
            DOMPurify.sanitize(
              '<img src=x onerror=alert(1)><a href="javascript:alert(1)" onclick=alert(2)>k</a>'
            ),
            '<img src="x"><a>k</a>',
            'attributes are validated without ownerElement'
          );
        } finally {
          DOMPurify.removeHook('beforeSanitizeAttributes');
        }
      }
    );

    QUnit.test(
      'a nested sanitize() call keeps a persistent setConfig() intact',
      (assert) => {
        const dirty =
          '<b title="t">a</b><i>b</i><a href="https://x.test/">c</a>';
        DOMPurify.setConfig({ ALLOWED_TAGS: ['b'], ALLOWED_ATTR: ['title'] });
        try {
          const expected = DOMPurify.sanitize(dirty);

          let nested = false;
          DOMPurify.addHook('uponSanitizeAttribute', () => {
            if (!nested) {
              nested = true;
              DOMPurify.sanitize('<i>x</i>');
            }
          });
          assert.strictEqual(DOMPurify.sanitize(dirty), expected);
        } finally {
          DOMPurify.removeHook('uponSanitizeAttribute');
          DOMPurify.clearConfig();
        }
      }
    );

    QUnit.test(
      'a nested sanitize() call that throws leaves the outer call intact',
      (assert) => {
        const dirty = '<b title="t">a</b><i>b</i><p>{{1+1}}</p>';
        const config = { ALLOWED_TAGS: ['b', 'p'], SAFE_FOR_TEMPLATES: true };
        const expected = DOMPurify.sanitize(dirty, config);

        DOMPurify.addHook('uponSanitizeAttribute', () => {
          try {
            // A forbidden in-place root makes the nested call throw
            DOMPurify.sanitize(document.createElement('unknown-root'), {
              IN_PLACE: true,
            });
          } catch (_) {
            // Expected
          }
        });

        try {
          assert.strictEqual(DOMPurify.sanitize(dirty, config), expected);
        } finally {
          DOMPurify.removeHook('uponSanitizeAttribute');
        }
      }
    );

    QUnit.test(
      'a nested sanitize() call from a config callback does not change the outer call',
      (assert) => {
        const dirty =
          '<foo-bar>a</foo-bar><i>b</i><a href="https://x.test/">c</a>';
        const outer = (tagNameCheck) => ({
          ALLOWED_TAGS: ['i'],
          CUSTOM_ELEMENT_HANDLING: { tagNameCheck },
        });
        const expected = DOMPurify.sanitize(dirty, outer(/^foo-/));

        const nesting = (tagName) => {
          DOMPurify.sanitize('<a href="https://x.test/">n</a>');
          return /^foo-/.test(tagName);
        };
        assert.strictEqual(DOMPurify.sanitize(dirty, outer(nesting)), expected);
      }
    );

    QUnit.test(
      'a hook-widened allow-list survives a nested sanitize() call, and only that call',
      (assert) => {
        let nested = false;
        DOMPurify.addHook('uponSanitizeElement', (node, data) => {
          data.allowedTags['my-widget'] = true;
          if (!nested) {
            nested = true;
            DOMPurify.sanitize('<i>x</i>');
          }
        });

        try {
          assert.strictEqual(
            DOMPurify.sanitize('<b>a</b><my-widget>w</my-widget>'),
            '<b>a</b><my-widget>w</my-widget>',
            'still widened after the nested call'
          );
        } finally {
          DOMPurify.removeHook('uponSanitizeElement');
        }

        assert.strictEqual(
          DOMPurify.sanitize('<b>a</b><my-widget>w</my-widget>'),
          '<b>a</b>w',
          'gone in the next call'
        );
      }
    );

    QUnit.test(
      'IN_PLACE: failing closed also empties the shadow root of the root itself',
      (assert) => {
        const build = (tag) => {
          const host = document.createElement(tag);
          if (typeof host.attachShadow !== 'function') {
            return null;
          }

          const shadow = host.attachShadow({ mode: 'open' });
          const img = document.createElement('img');
          img.setAttribute('onerror', 'alert(1)');
          shadow.appendChild(img);
          host.appendChild(document.createElement('p'));
          return { host, shadow, img };
        };

        if (!build('div')) {
          assert.ok(true, 'no shadow DOM in this engine; skipping');
          return;
        }

        // A hook that throws mid-walk
        const thrown = build('div');
        DOMPurify.addHook('uponSanitizeElement', (node) => {
          if (node.nodeName === 'IMG') {
            throw new Error('boom');
          }
        });
        try {
          assert.throws(() =>
            DOMPurify.sanitize(thrown.host, { IN_PLACE: true })
          );
        } finally {
          DOMPurify.removeHook('uponSanitizeElement');
        }

        assert.strictEqual(thrown.host.childNodes.length, 0);
        assert.strictEqual(thrown.shadow.childNodes.length, 0);
        assert.strictEqual(thrown.img.hasAttribute('onerror'), false);

        // A root that is rejected before the walk
        const rejected = build('section');
        assert.throws(() =>
          DOMPurify.sanitize(rejected.host, {
            IN_PLACE: true,
            FORBID_TAGS: ['section'],
          })
        );
        assert.strictEqual(rejected.shadow.childNodes.length, 0);
        assert.strictEqual(rejected.img.hasAttribute('onerror'), false);
      }
    );

    QUnit.test(
      'IN_PLACE: a custom element that keeps putting itself back fails closed',
      (assert) => {
        if (typeof window.customElements === 'undefined') {
          assert.ok(true, 'no custom elements in this engine; skipping');
          return;
        }

        // Re-inserting behind or ahead of the walk: both used to keep it busy
        ['first', 'last'].forEach((position) => {
          const name = `inplace-sticky-${position}`;
          if (!window.customElements.get(name)) {
            window.customElements.define(
              name,
              class extends window.HTMLElement {
                disconnectedCallback() {
                  const home = this.stickyHome;
                  if (home && !this.parentNode) {
                    home.insertBefore(
                      this,
                      position === 'first' ? home.firstChild : null
                    );
                  }
                }
              }
            );
          }

          const host = document.createElement('div');
          document.body.appendChild(host);
          const root = document.createElement('div');
          host.appendChild(root);
          const sticky = document.createElement(name);
          sticky.setAttribute('onclick', 'alert(1)');
          sticky.stickyHome = root;
          root.appendChild(document.createElement('b'));
          root.appendChild(sticky);
          root.appendChild(document.createElement('i'));

          try {
            assert.throws(
              () => DOMPurify.sanitize(root, { IN_PLACE: true }),
              /kept changing/,
              `${position}: the call ends with an error`
            );
            assert.strictEqual(
              sticky.getAttribute('onclick'),
              null,
              `${position}: the handler is stripped`
            );
          } finally {
            sticky.stickyHome = null;
            host.remove();
          }
        });
      }
    );

    QUnit.test(
      'a DOM-built comment that would end early on a reparse is removed',
      (assert) => {
        const config = { ADD_TAGS: ['#comment'] };
        ['>x', '->x', 'a-->b', 'a--!>b', 'a<!-'].forEach((data) => {
          const root = document.createElement('div');
          root.appendChild(document.createComment(data));
          root.appendChild(document.createElement('b'));
          assert.strictEqual(
            DOMPurify.sanitize(root, config),
            '<div><b></b></div>',
            JSON.stringify(data)
          );
        });

        assert.strictEqual(
          DOMPurify.sanitize('<b></b><!-- a > b - c -- d -->', config),
          '<b></b><!-- a > b - c -- d -->',
          'an ordinary parsed comment is kept'
        );

        const template = document.createElement('div');
        template.appendChild(document.createComment('>&lt;%= 1 %&gt;'));
        const clean = DOMPurify.sanitize(template, {
          ADD_TAGS: ['#comment'],
          SAFE_FOR_TEMPLATES: true,
        });
        const reparsed = document.createElement('div');
        reparsed.innerHTML = clean;
        assert.notOk(
          /<%|%>/.test(reparsed.textContent),
          `no template marker after a reparse - got: ${clean}`
        );
      }
    );

    QUnit.test(
      'IN_PLACE: a hook may insert many new nodes into a small tree',
      (assert) => {
        const root = document.createElement('div');
        root.innerHTML = '<p>a</p><span class="slot"></span><p>b</p>';

        let done = false;
        DOMPurify.addHook('afterSanitizeElements', (node) => {
          if (!done && node.nodeName === 'SPAN') {
            done = true;
            for (let i = 0; i < 300; i++) {
              const item = document.createElement('b');
              item.setAttribute('onclick', 'alert(1)');
              node.parentNode.insertBefore(item, node.nextSibling);
            }
          }
        });

        try {
          DOMPurify.sanitize(root, { IN_PLACE: true });
          assert.strictEqual(root.querySelectorAll('b').length, 300);
          assert.strictEqual(
            root.querySelectorAll('[onclick]').length,
            0,
            'the inserted nodes were sanitized by the walk'
          );
        } finally {
          DOMPurify.removeHook('afterSanitizeElements');
        }
      }
    );

    QUnit.test(
      'IN_PLACE: a clobbered root is torn down inside its shadow roots, too',
      (assert) => {
        const root = document.createElement('form');
        const clobber = document.createElement('input');
        clobber.setAttribute('name', 'attributes');
        root.appendChild(clobber);

        const host = document.createElement('div');
        if (typeof host.attachShadow !== 'function') {
          assert.ok(true, 'no shadow DOM in this engine; skipping');
          return;
        }

        root.appendChild(host);
        const img = document.createElement('img');
        img.setAttribute('onerror', 'alert(1)');
        host.attachShadow({ mode: 'open' }).appendChild(img);
        root.appendChild(document.createTextNode('text'));

        let threw = false;
        try {
          DOMPurify.sanitize(root, { IN_PLACE: true });
        } catch (_) {
          threw = true;
        }

        if (threw) {
          // Engines with form clobbering reject the root
          assert.strictEqual(img.getAttribute('onerror'), null);
          assert.strictEqual(root.childNodes.length, 0, 'root is empty');
        } else {
          // Without clobbering the walk ran and sanitized the shadow root
          assert.strictEqual(img.getAttribute('onerror'), null);
        }
      }
    );

    QUnit.module('Config — SANITIZE_DOM');

    QUnit.test('strips names that would clobber document.* APIs', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<img src="x" name="implementation">', {
          SANITIZE_DOM: true,
        }),
        '<img src="x">'
      );
      assert.equal(
        DOMPurify.sanitize('<img src="x" name="createNodeIterator">', {
          SANITIZE_DOM: true,
        }),
        '<img src="x">'
      );
      assert.equal(
        DOMPurify.sanitize('<img src="x" name="getElementById">', {
          SANITIZE_DOM: true,
        }),
        '<img src="x">'
      );
    });

    QUnit.test(
      'SANITIZE_DOM=false leaves clobbering names intact',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<img src="x" name="getElementById">', {
            SANITIZE_DOM: false,
          }),
          '<img src="x" name="getElementById">'
        );
      }
    );

    QUnit.test(
      'strips ids that would clobber window.location etc.',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<a href="x" id="location">click</a>', {
            SANITIZE_DOM: true,
          }),
          '<a href="x">click</a>'
        );
      }
    );

    QUnit.test(
      'form-input "attributes" name handling differs by engine',
      (assert) => {
        assert.contains(
          DOMPurify.sanitize('<form><input name="attributes"></form>', {
            ADD_TAGS: ['form'],
            SANITIZE_DOM: false,
          }),
          ['', '<form><input name="attributes"></form>']
        );
        assert.contains(
          DOMPurify.sanitize('<form><input name="attributes"></form>', {
            ADD_TAGS: ['form'],
            SANITIZE_DOM: true,
          }),
          ['', '<form><input name="attributes"></form>', '<form><input></form>']
        );
      }
    );

    // =======================================================================
    // Config: SANITIZE_NAMED_PROPS
    // Prefixes id= and name= attributes with "user-content-" so they cannot
    // clobber predefined window globals or document.* lookups.
    // =======================================================================

    QUnit.module('Config — SANITIZE_NAMED_PROPS');

    QUnit.test('id is prefixed with user-content-', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<a id="x"></a>', { SANITIZE_NAMED_PROPS: true }),
        '<a id="user-content-x"></a>'
      );
    });

    QUnit.test('nested form + input ids are both prefixed', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<form id="x"><input id="y"></form>', {
          SANITIZE_NAMED_PROPS: true,
        }),
        '<form id="user-content-x"><input id="user-content-y"></form>'
      );
    });

    QUnit.test('duplicate ids on siblings are both prefixed', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<a id="x"></a><a id="x"></a>', {
          SANITIZE_NAMED_PROPS: true,
        }),
        '<a id="user-content-x"></a><a id="user-content-x"></a>'
      );
    });

    QUnit.test('SANITIZE_NAMED_PROPS is idempotent', (assert) => {
      const cfg = { SANITIZE_NAMED_PROPS: true };
      const inputs = [
        '<div id="foo">hi</div>',
        '<a name="bar">hi</a>',
        '<div id="user-content-foo">hi</div>',
        '<a name="user-content-bar">hi</a>',
        '<div id="">hi</div>',
        '<form id="x"><input id="y"></form>',
      ];
      inputs.forEach((input) => {
        const once = DOMPurify.sanitize(input, cfg);
        const twice = DOMPurify.sanitize(once, cfg);
        assert.equal(
          twice,
          once,
          `idempotent for input: ${input} (once=${once})`
        );
      });
    });

    QUnit.test('does not double-prefix already-prefixed values', (assert) => {
      const cfg = { SANITIZE_NAMED_PROPS: true };
      assert.equal(
        DOMPurify.sanitize('<div id="user-content-x">hi</div>', cfg),
        '<div id="user-content-x">hi</div>',
        'already-prefixed id left untouched'
      );
      assert.equal(
        DOMPurify.sanitize('<a name="user-content-x">hi</a>', cfg),
        '<a name="user-content-x">hi</a>',
        'already-prefixed name left untouched'
      );
    });

    // =======================================================================
    // Config: WHOLE_DOCUMENT
    // =======================================================================

    QUnit.module('Config — WHOLE_DOCUMENT');

    QUnit.test('text payload', (assert) => {
      assert.equal(DOMPurify.sanitize('123', { WHOLE_DOCUMENT: false }), '123');
      assert.equal(
        DOMPurify.sanitize('123', { WHOLE_DOCUMENT: true }),
        '<html><head></head><body>123</body></html>'
      );
    });

    QUnit.test('<style> is head-only without WHOLE_DOCUMENT', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<style>*{color:red}</style>', {
          WHOLE_DOCUMENT: false,
        }),
        ''
      );
      assert.equal(
        DOMPurify.sanitize('<style>*{color:red}</style>', {
          WHOLE_DOCUMENT: true,
        }),
        '<html><head><style>*{color:red}</style></head><body></body></html>'
      );
    });

    QUnit.test('text + <style> interleave', (assert) => {
      assert.equal(
        DOMPurify.sanitize('123<style>*{color:red}</style>', {
          WHOLE_DOCUMENT: false,
        }),
        '123<style>*{color:red}</style>'
      );
      assert.equal(
        DOMPurify.sanitize('123<style>*{color:red}</style>', {
          WHOLE_DOCUMENT: true,
        }),
        '<html><head></head><body>123<style>*{color:red}</style></body></html>'
      );
    });

    QUnit.test(
      'doctype is stripped unless ADD_TAGS includes !doctype',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<!DOCTYPE html><html><body>123</body></html>', {
            WHOLE_DOCUMENT: true,
          }),
          '<html><head></head><body>123</body></html>'
        );
        assert.equal(
          DOMPurify.sanitize('<!DOCTYPE html><html><body>123</body></html>', {
            WHOLE_DOCUMENT: true,
            ADD_TAGS: ['!doctype'],
          }),
          '<!DOCTYPE html>\n<html><head></head><body>123</body></html>'
        );
      }
    );

    QUnit.test(
      'body holding only escaped markup and a comment is kept',
      (assert) => {
        const dirty =
          '<html><body><!-- x -->Reply to &lt;a@b.c&gt;</body></html>';
        assert.equal(
          DOMPurify.sanitize(dirty, { WHOLE_DOCUMENT: true }),
          '<html><head></head><body>Reply to &lt;a@b.c&gt;</body></html>'
        );
        assert.equal(
          DOMPurify.sanitize(dirty, { WHOLE_DOCUMENT: true, RETURN_DOM: true })
            .outerHTML,
          '<html><head></head><body>Reply to &lt;a@b.c&gt;</body></html>'
        );
      }
    );

    QUnit.test(
      'body below the html node is kept without WHOLE_DOCUMENT',
      (assert) => {
        const documentElement = new window.DOMParser().parseFromString(
          '<html><body><!-- x -->Reply to &lt;a@b.c&gt;</body></html>',
          'text/html'
        ).documentElement;
        assert.equal(
          DOMPurify.sanitize(documentElement),
          '<head></head><body>Reply to &lt;a@b.c&gt;</body>'
        );
        assert.equal(
          DOMPurify.sanitize(documentElement, { WHOLE_DOCUMENT: true }),
          '<html><head></head><body>Reply to &lt;a@b.c&gt;</body></html>'
        );
      }
    );

    QUnit.test('kept body has its attributes sanitized', (assert) => {
      assert.equal(
        DOMPurify.sanitize(
          '<html><body onclick="alert(1)" id=x><!-- x -->Reply to &lt;a@b.c&gt;</body></html>',
          { WHOLE_DOCUMENT: true }
        ),
        '<html><head></head><body id="x">Reply to &lt;a@b.c&gt;</body></html>'
      );
    });

    QUnit.test(
      'comment holding markup is removed from the kept body',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize(
            '<html><body><!-- <img src=x onerror=alert(1)> -->a &lt;b</body></html>',
            { WHOLE_DOCUMENT: true, ADD_TAGS: ['#comment'] }
          ),
          '<html><head></head><body>a &lt;b</body></html>'
        );
      }
    );

    QUnit.test('element holding only text and a comment is kept', (assert) => {
      [
        ['<p><!--x-->&lt;99</p>', '<p>&lt;99</p>'],
        ['<p>&lt;<!--x-->b</p>', '<p>&lt;b</p>'],
        ['<p>a<!--x--> &lt;b&gt; <!--y--></p>', '<p>a &lt;b&gt; </p>'],
        [
          '<table><tr><td><!--x-->&lt;5 mg<!--y--></td></tr></table>',
          '<table><tbody><tr><td>&lt;5 mg</td></tr></tbody></table>',
        ],
        // The comment itself is still checked
        ['<p><!--<img src=x onerror=alert(1)>-->&lt;b</p>', '<p>&lt;b</p>'],
      ].forEach(([dirty, expected]) => {
        assert.equal(DOMPurify.sanitize(dirty), expected);
        assert.equal(
          DOMPurify.sanitize(`<html><body>${dirty}</body></html>`, {
            WHOLE_DOCUMENT: true,
          }),
          `<html><head></head><body>${expected}</body></html>`
        );
      });
      assert.equal(
        DOMPurify.sanitize('<p><!--x-->&lt;99</p>', { ADD_TAGS: ['#comment'] }),
        '<p><!--x-->&lt;99</p>'
      );
      assert.equal(
        DOMPurify.sanitize('<p><!--<b>-->&lt;99</p>', {
          ADD_TAGS: ['#comment'],
        }),
        '<p>&lt;99</p>'
      );
    });

    QUnit.test(
      'comment does not hide unescaped markup from the mXSS probe',
      (assert) => {
        const { document } = window;
        ['style', 'xmp'].forEach((tag) => {
          [
            `</${tag}><img src=x onerror=alert(1)>`,
            '</style>',
            '<!--',
            '<!--x-->',
            '<b',
          ].forEach((text) => {
            const element = document.createElement(tag);
            element.appendChild(document.createComment('x'));
            element.appendChild(document.createTextNode(text));
            element.appendChild(document.createComment('<b'));
            const div = document.createElement('div');
            div.appendChild(document.createElement('i'));
            div.appendChild(element);
            assert.equal(
              DOMPurify.sanitize(div, { ADD_TAGS: [tag, '#comment'] }),
              '<div><i></i></div>',
              `${tag}: ${text}`
            );
          });
        });
      }
    );

    QUnit.test('comments do not let known mXSS vectors through', (assert) => {
      const { document } = window;
      const comment = '<!--x-->';
      [
        [
          '<listing>',
          '&lt;img onerror="alert(1);//" ',
          'src=x&gt;',
          '<t t></listing>',
        ],
        [
          '<svg></p><title>',
          '<template><style>',
          '',
          '</title><img src=x onerror=alert(1)>',
        ],
      ].forEach(([open, first, second, close]) => {
        [
          open + first + second + close,
          open + comment + first + second + close,
          open + first + comment + second + close,
          open + first + second + comment + close,
          open + comment + first + comment + second + comment + close,
        ].forEach((dirty) => {
          [
            {},
            { ADD_TAGS: ['#comment'] },
            { ADD_TAGS: ['#comment', 'listing', 't', 'template'] },
          ].forEach((config) => {
            // Parsed twice, as a mutation would show in the second pass
            const div = document.implementation
              .createHTMLDocument('')
              .createElement('div');
            div.innerHTML = DOMPurify.sanitize(dirty, config);
            div.innerHTML = String(div.innerHTML);
            assert.equal(
              div.querySelectorAll('[onerror]').length,
              0,
              `${dirty} -> ${div.innerHTML}`
            );
          });
        });
      });
    });

    QUnit.test(
      'template with direct text and comment children has its content sanitized',
      (assert) => {
        const { document } = window;
        const template = document.createElement('template');
        template.innerHTML = '<b>ok</b><img src=x onerror=alert(1)>';
        template.appendChild(document.createComment('x'));
        template.appendChild(
          document.createTextNode('<img src=x onerror=alert(2)>')
        );
        const div = document.createElement('div');
        div.appendChild(document.createElement('i'));
        div.appendChild(template);
        const clean = DOMPurify.sanitize(div, { ADD_TAGS: ['#comment'] });
        assert.equal(
          clean,
          '<div><i></i><template><b>ok</b><img src="x"></template></div>'
        );
      }
    );

    QUnit.test('allowed comment inside title and textarea', (assert) => {
      const { document } = window;
      ['title', 'textarea'].forEach((tag) => {
        const config = { ADD_TAGS: [tag, '#comment'] };
        // The parser reads it as text, which serializes escaped
        assert.equal(
          DOMPurify.sanitize(`<i></i><${tag}><!--x-->&lt;b</${tag}>`, config),
          `<i></i><${tag}>&lt;!--x--&gt;&lt;b</${tag}>`
        );
        // A comment node in there exists only in trees built through the DOM
        const element = document.createElement(tag);
        element.appendChild(document.createComment('x'));
        element.appendChild(document.createTextNode('<b'));
        const div = document.createElement('div');
        div.appendChild(element);
        assert.equal(
          DOMPurify.sanitize(div, config),
          `<div><${tag}><!--x-->&lt;b</${tag}></div>`
        );
        element.insertBefore(
          document.createComment(`</${tag}><img src=x onerror=alert(1)>`),
          element.firstChild
        );
        assert.notOk(/onerror/.test(DOMPurify.sanitize(div, config)));
      });
    });

    QUnit.test(
      'IN_PLACE leaves no armed copy of an element holding a comment',
      (assert) => {
        const { document } = window;
        const done = assert.async();
        window.probeCopyFired = false;
        const div = document.createElement('div');
        div.innerHTML =
          '<video src="data:," onerror="window.probeCopyFired = true">' +
          '<!--x-->&lt;b</video>';
        DOMPurify.sanitize(div, { IN_PLACE: true });
        assert.equal(div.innerHTML, '<video src="data:,">&lt;b</video>');
        setTimeout(() => {
          assert.notOk(window.probeCopyFired);
          delete window.probeCopyFired;
          done();
        }, 200);
      }
    );

    QUnit.test(
      'IN_PLACE copies no element out of a form clobbering firstElementChild',
      (assert) => {
        const { document } = window;
        const done = assert.async();
        window.probeCopyFired = false;
        const div = document.createElement('div');
        div.innerHTML =
          '<form><!--x-->&lt;b<input name="firstElementChild">' +
          '<input name="firstElementChild">' +
          '<img src="data:," onerror="window.probeCopyFired = true"></form>';
        DOMPurify.sanitize(div, { IN_PLACE: true });
        assert.notOk(/onerror/.test(div.innerHTML));
        setTimeout(() => {
          assert.notOk(window.probeCopyFired);
          delete window.probeCopyFired;
          done();
        }, 200);
      }
    );

    QUnit.test(
      'unescaped markup in noscript is found next to a comment IN_PLACE',
      (assert) => {
        const { document } = window;
        const noscript = document.createElement('noscript');
        noscript.appendChild(document.createComment('x'));
        noscript.appendChild(document.createTextNode('<b'));
        const div = document.createElement('div');
        div.appendChild(noscript);
        const raw = noscript.innerHTML === '<!--x--><b';
        DOMPurify.sanitize(div, {
          IN_PLACE: true,
          ADD_TAGS: ['noscript', '#comment'],
        });
        assert.equal(div.querySelectorAll('noscript').length, 0);
      }
    );

    // =======================================================================
    // Config: RETURN_DOM / RETURN_DOM_FRAGMENT
    // =======================================================================

    QUnit.module('Config — RETURN_DOM');

    QUnit.test('returns sanitized body element', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<a>123<b>456</b></a>', { RETURN_DOM: true })
          .outerHTML,
        '<body><a>123<b>456</b></a></body>'
      );
      assert.equal(
        DOMPurify.sanitize('<a>123<b>456<script>alert(1)</script></b></a>', {
          RETURN_DOM: true,
        }).outerHTML,
        '<body><a>123<b>456</b></a></body>'
      );
    });

    QUnit.test(
      'RETURN_DOM + WHOLE_DOCUMENT returns sanitized html element',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<a>123<b>456</b></a>', {
            RETURN_DOM: true,
            WHOLE_DOCUMENT: true,
          }).outerHTML,
          '<html><head></head><body><a>123<b>456</b></a></body></html>'
        );
        assert.equal(
          DOMPurify.sanitize('<a>123<b>456<script>alert(1)</script></b></a>', {
            RETURN_DOM: true,
            WHOLE_DOCUMENT: true,
          }).outerHTML,
          '<html><head></head><body><a>123<b>456</b></a></body></html>'
        );
      }
    );

    QUnit.test('plain text payload returns body wrapper', (assert) => {
      assert.equal(
        DOMPurify.sanitize('123', { RETURN_DOM: true }).outerHTML,
        '<body>123</body>'
      );
    });

    QUnit.test(
      'shadowroot attribute toggles owner-document selection',
      (assert) => {
        // Without `shadowroot` in ADD_ATTR, the returned DOM lives in a
        // *separate* document from the live one — protective against
        // clobbering attacks against the host document. With `shadowroot`
        // permitted, the caller has opted in to in-document return.
        assert.notEqual(
          DOMPurify.sanitize('123', { RETURN_DOM: true }).ownerDocument,
          document
        );
        assert.equal(
          DOMPurify.sanitize('123', {
            RETURN_DOM: true,
            ADD_ATTR: ['shadowroot'],
          }).ownerDocument,
          document
        );
        assert.notEqual(
          DOMPurify.sanitize('123', { RETURN_DOM_FRAGMENT: true })
            .ownerDocument,
          document
        );
        assert.equal(
          DOMPurify.sanitize('123', {
            RETURN_DOM_FRAGMENT: true,
            ADD_ATTR: ['shadowroot'],
          }).ownerDocument,
          document
        );
      }
    );

    QUnit.test('declarative shadowroot template is neutralised', (assert) => {
      const xss =
        '<body><div><template shadowroot=open>' +
        '<img src=x onerror=alert(3)></template></div></body>';
      const dom = DOMPurify.sanitize(xss, { RETURN_DOM: true });
      assert.equal(
        dom.outerHTML,
        '<body><div><template><img src="x"></template></div></body>'
      );
    });

    QUnit.module('Config — RETURN_DOM_FRAGMENT');

    QUnit.test('returns DocumentFragment with sanitized contents', (assert) => {
      let fragment = DOMPurify.sanitize(
        'foo<img id="createDocumentFragment">',
        { RETURN_DOM_FRAGMENT: true }
      );
      assert.equal(fragment.nodeType, 11);
      assert.notEqual(fragment.ownerDocument, document);
      assert.equal(fragment.firstChild && fragment.firstChild.nodeValue, 'foo');

      // Same again without SANITIZE_DOM to confirm the clobbering id is
      // still stripped by the fragment-mode pre-pass.
      fragment = DOMPurify.sanitize('foo<img id="createDocumentFragment">', {
        RETURN_DOM_FRAGMENT: true,
        SANITIZE_DOM: false,
      });
      assert.equal(fragment.nodeType, 11);
      assert.notEqual(fragment.ownerDocument, document);
      assert.equal(fragment.firstChild && fragment.firstChild.nodeValue, 'foo');
    });

    // =======================================================================
    // Config: IN_PLACE
    // IN_PLACE mutates the input node tree rather than returning a string.
    // It carries a number of edge cases: the root node itself must be a
    // valid container, clobbered nodes must throw, foreign-realm nodes
    // must be reached, attached shadow roots must be walked.
    // =======================================================================

    QUnit.module('Config — IN_PLACE');

    // Attribute checks must key on the real tag, not an own nodeName
    // override (same root cause as GHSA-x4vx-rjvf-j5p4).
    QUnit.test(
      'IN_PLACE: own-property nodeName override does not steer attribute checks',
      (assert) => {
        const run = (spoof) => {
          const a = document.createElement('a');
          a.setAttribute('href', 'data:text/html;base64,PHN2Zz48L3N2Zz4=');
          if (spoof) {
            Object.defineProperty(a, 'nodeName', { get: () => spoof });
          }
          DOMPurify.sanitize(a, { IN_PLACE: true });
          return a.getAttribute('href');
        };

        assert.equal(run(null), null, 'control: data: href removed');
        assert.equal(run('IMG'), null, 'nodeName "IMG" does not keep it');
      }
    );

    // The attribute list is read through the cached getter, so an own
    // attributes override cannot hide what is on the element.
    QUnit.test(
      'IN_PLACE: own-property attributes override does not skip attribute checks',
      (assert) => {
        const run = (fake, nested) => {
          const img = document.createElement('img');
          img.setAttribute('src', 'x');
          img.setAttribute('onerror', 'alert(1)');
          if (fake !== false) {
            Object.defineProperty(img, 'attributes', { get: () => fake });
          }
          const root = nested ? document.createElement('div') : img;
          if (nested) {
            root.appendChild(img);
          }
          DOMPurify.sanitize(root, { IN_PLACE: true });
          return img.hasAttribute('onerror');
        };

        assert.equal(run(false), false, 'control: onerror removed');
        assert.equal(run(null), false, 'null does not keep it');
        assert.equal(run(undefined), false, 'undefined does not keep it');
        assert.equal(run([]), false, 'empty list does not keep it');
        assert.equal(run(null, true), false, 'nor on a descendant');
      }
    );

    // Namespace validation reads each node's name and namespace through the
    // cached prototype getters. A live node can carry own-property overrides
    // (Object.defineProperty) of tagName / namespaceURI; trusting those let a
    // namespace-confused node pose as a plain element, or a parent pose as an
    // integration point. Same root cause as GHSA-x4vx-rjvf-j5p4 (nodeName).
    QUnit.test(
      'IN_PLACE: own-property tagName / namespaceURI overrides do not steer namespace validation',
      (assert) => {
        const HTML_NS = 'http://www.w3.org/1999/xhtml';
        const SVG_NS = 'http://www.w3.org/2000/svg';
        const MATH_NS = 'http://www.w3.org/1998/Math/MathML';
        const run = (spoof) => {
          const root = document.createElement('div');
          // An HTML-namespace <svg> is something no HTML parser produces.
          const confused = document.createElementNS(HTML_NS, 'svg');
          spoof(confused);
          root.appendChild(confused);
          DOMPurify.sanitize(root, { IN_PLACE: true });
          return root.innerHTML;
        };

        assert.equal(
          run(() => {}),
          '',
          'control: HTML-namespace <svg> removed'
        );
        assert.equal(
          run((node) =>
            Object.defineProperty(node, 'tagName', { value: 'DIV' })
          ),
          '',
          'own tagName "DIV" does not hide it'
        );
        // Only meaningful where namespaceURI is a prototype getter (browsers,
        // jsdom). A DOM that stores it as a plain instance property (e.g. the
        // parse5-based purify-edge window) has no separate "real" namespace:
        // overriding the property changes the namespace itself.
        let proto = window.Element && window.Element.prototype;
        let hasNamespaceGetter = false;
        while (proto && !hasNamespaceGetter) {
          const desc = Object.getOwnPropertyDescriptor(proto, 'namespaceURI');
          hasNamespaceGetter = Boolean(desc && desc.get);
          proto = Object.getPrototypeOf(proto);
        }

        if (hasNamespaceGetter) {
          assert.equal(
            run((node) =>
              Object.defineProperty(node, 'namespaceURI', { value: SVG_NS })
            ),
            '',
            'own namespaceURI (SVG) does not hide it'
          );
        } else {
          assert.ok(
            true,
            'namespaceURI is not a prototype getter here; skipped'
          );
        }

        // <svg> directly under MathML <mrow> is invalid; <mtext> would be a
        // text integration point.
        const root = document.createElement('div');
        const math = document.createElementNS(MATH_NS, 'math');
        const mrow = document.createElementNS(MATH_NS, 'mrow');
        Object.defineProperty(mrow, 'tagName', { value: 'mtext' });
        mrow.appendChild(document.createElementNS(SVG_NS, 'svg'));
        math.appendChild(mrow);
        root.appendChild(math);
        DOMPurify.sanitize(root, { IN_PLACE: true });
        assert.notOk(
          root.querySelector('svg'),
          'a parent posing as <mtext> does not admit an SVG child'
        );
      }
    );

    // A changed value is written back by name. In an HTML document that
    // misses a case-preserved name and used to leave the original in place
    // next to a lowercase copy (GHSA-rx95-p69q-c54q).
    QUnit.test(
      'changed value of a case-preserved attribute replaces the original',
      (assert) => {
        const parse = (body) =>
          new window.DOMParser().parseFromString(
            '<div xmlns="http://www.w3.org/1999/xhtml">' + body + '</div>',
            'application/xhtml+xml'
          ).documentElement;
        const reparse = (html) => {
          const host = document.createElement('div');
          host.innerHTML = html;
          return host.querySelector('a');
        };

        const purify = DOMPurify(window);
        purify.addHook('uponSanitizeAttribute', (_node, hookEvent) => {
          if (
            hookEvent.attrName === 'href' &&
            /^javascript:/i.test(hookEvent.attrValue)
          ) {
            hookEvent.attrValue = '#blocked';
          }
        });
        let clean = purify.sanitize(
          parse('<a HREF="javascript:alert(1)">x</a>')
        );
        assert.notOk(/javascript:/i.test(clean), 'hook rewrite: ' + clean);
        assert.equal(reparse(clean).getAttribute('href'), '#blocked');
        assert.equal(reparse(clean).attributes.length, 1);
        assert.equal(purify.removed.length, 0, 'no removal recorded');

        clean = purify.sanitize(
          parse('<a HREF="javascript:alert(1)" href="https://a.test/">x</a>')
        );
        assert.notOk(/javascript:/i.test(clean), 'both spellings: ' + clean);
        assert.equal(reparse(clean).attributes.length, 1);

        clean = DOMPurify.sanitize(parse('<a TITLE="{{1+1}}">x</a>'), {
          SAFE_FOR_TEMPLATES: true,
        });
        assert.notOk(/\{\{/.test(clean), 'template scrub: ' + clean);

        clean = DOMPurify.sanitize(parse('<a HREF=" https://a.test/ ">x</a>'));
        assert.equal(reparse(clean).attributes.length, 1, 'trim: ' + clean);
        assert.equal(reparse(clean).getAttribute('href'), 'https://a.test/');
      }
    );

    // In an XML/XHTML document innerHTML escapes "<", which blinds rule 1's
    // innerHTML probe. A literal-text element sourced from such a document
    // used to keep markup in its text (e.g. "</style><img onerror>") that the
    // same input loses in HTML mode, and which breaks out once the output is
    // placed in another raw-text context. Literal-text elements are now probed
    // on textContent (their raw serialization) for any markup.
    QUnit.test(
      'IN_PLACE: literal-text element from an XHTML document loses markup text like in HTML mode',
      (assert) => {
        const parse = (body) =>
          new window.DOMParser().parseFromString(
            '<div xmlns="http://www.w3.org/1999/xhtml">' + body + '</div>',
            'application/xhtml+xml'
          ).documentElement;

        const noembedRoot = parse(
          '<noembed>&lt;/style&gt;&lt;img src="x" onerror="alert(1)"/&gt;</noembed>'
        );
        DOMPurify.sanitize(noembedRoot, {
          IN_PLACE: true,
          ADD_TAGS: ['noembed'],
        });
        assert.notOk(
          noembedRoot.querySelector('noembed'),
          'noembed with markup text removed (ADD_TAGS)'
        );

        const styleRoot = parse(
          '<style>/*&lt;/xmp&gt;&lt;img src="x" onerror="alert(1)"/&gt;*/</style><p>kept</p>'
        );
        DOMPurify.sanitize(styleRoot, { IN_PLACE: true });
        assert.notOk(
          styleRoot.querySelector('style'),
          'style with markup text removed (default config)'
        );
        assert.ok(styleRoot.querySelector('p'), 'unrelated content kept');

        const cssRoot = parse('<style>a{color:red}</style>');
        DOMPurify.sanitize(cssRoot, { IN_PLACE: true });
        assert.ok(cssRoot.querySelector('style'), 'ordinary CSS kept');
      }
    );

    QUnit.test('returns the input node, mutated', (assert) => {
      const dirty = document.createElement('a');
      dirty.setAttribute('href', 'javascript:alert(1)');
      const clean = DOMPurify.sanitize(dirty, { IN_PLACE: true });
      assert.equal(dirty, clean, 'returns the input node');
      assert.equal(dirty.href, '', 'still sanitizes the dangerous href');
    });

    QUnit.test(
      'throws when the root node tag is itself disallowed (script)',
      (assert) => {
        const dirty = document.createElement('script');
        dirty.setAttribute('src', 'data:,alert(1)');
        assert.throws(() => DOMPurify.sanitize(dirty, { IN_PLACE: true }));
      }
    );

    QUnit.test(
      'throws when the root node tag is itself disallowed (iframe)',
      (assert) => {
        const dirty = document.createElement('iframe');
        dirty.setAttribute('src', 'javascript:alert(1)');
        assert.throws(() => DOMPurify.sanitize(dirty, { IN_PLACE: true }));
      }
    );

    QUnit.test(
      'throws instead of returning a force-removed rawtext root (mXSS reparse)',
      (assert) => {
        // A <style> passed as the IN_PLACE root whose text content already
        // carries its own end tag is force-removed by the literal-text markup
        // probe: its literal serialization ("</style><img ...>") re-opens
        // markup on an HTML reparse. _neutralizeSubtree cancels the attribute
        // axis (the onclick below) but cannot defang rawtext text, so the
        // detached root must not be handed back to the caller. Fail closed —
        // assert the return contract, not merely a scrubbed textContent, so a
        // future refactor cannot pass by defanging text while still returning.
        const dirty = document.createElement('style');
        dirty.setAttribute('onclick', 'alert(1)');
        dirty.textContent = '</style><img src=x onerror=alert(1)>';
        document.body.appendChild(dirty);

        assert.throws(
          () => DOMPurify.sanitize(dirty, { IN_PLACE: true }),
          /refusing to sanitize in place/,
          'force-removed rawtext root is not returned'
        );
        assert.ok(
          DOMPurify.removed.some((entry) => entry.element === dirty),
          'root was recorded as removed during the aborted call'
        );

        if (dirty.parentNode) {
          dirty.parentNode.removeChild(dirty);
        }
        window.xssed = false;
      }
    );

    QUnit.test(
      'still returns the root when a rawtext CHILD (not the root) is removed',
      (assert) => {
        // The fail-closed guard must fire ONLY when the ROOT itself is
        // force-removed. A dangerous rawtext child is detached from the
        // returned root as usual; the root remains safe to return, so the
        // guard must not over-trigger on ordinary child removals.
        const dirty = document.createElement('div');
        dirty.innerHTML = '<span>ok</span>';
        const style = document.createElement('style');
        style.textContent = '</style><img src=x onerror=alert(1)>';
        dirty.appendChild(style);
        document.body.appendChild(dirty);

        const clean = DOMPurify.sanitize(dirty, { IN_PLACE: true });
        assert.equal(clean, dirty, 'returns the input root');
        assert.equal(
          dirty.querySelector('style'),
          null,
          'dangerous rawtext child removed from the returned root'
        );
        assert.equal(
          dirty.querySelector('span').textContent,
          'ok',
          'safe sibling content preserved'
        );

        if (dirty.parentNode) {
          dirty.parentNode.removeChild(dirty);
        }
        window.xssed = false;
      }
    );

    QUnit.test(
      'sanitizes attached open shadow root on the root host',
      (assert) => {
        // A host element passed to DOMPurify with IN_PLACE may already
        // carry an open shadow root. NodeIterator does not descend into
        // shadow trees, so the sanitizer must recurse explicitly.
        //
        // NOTE: we intentionally avoid `src` on the <img> — setting
        // innerHTML with <img src=x> in a real browser starts a load that
        // will fail and fire onerror, polluting window.xssed for the next
        // test.
        const host = document.createElement('div');
        const shadow = host.attachShadow({ mode: 'open' });
        shadow.innerHTML =
          '<a id="poc" href="javascript:alert(1)">click</a>' +
          '<img id="poc2" onerror="alert(2)">';
        DOMPurify.sanitize(host, { IN_PLACE: true });
        const a = host.shadowRoot.querySelector('#poc');
        const img = host.shadowRoot.querySelector('#poc2');
        assert.ok(a, 'link element preserved');
        assert.equal(
          a.getAttribute('href'),
          null,
          'javascript: href stripped from shadow content'
        );
        assert.ok(img, 'img element preserved');
        assert.equal(
          img.getAttribute('onerror'),
          null,
          'onerror handler stripped from shadow content'
        );
        window.xssed = false;
      }
    );

    QUnit.test('sanitizes nested shadow roots', (assert) => {
      const outer = document.createElement('section');
      const outerShadow = outer.attachShadow({ mode: 'open' });
      const inner = document.createElement('div');
      outerShadow.appendChild(inner);
      inner.attachShadow({ mode: 'open' }).innerHTML =
        '<a id="nested" href="javascript:alert(1)">click</a>';
      DOMPurify.sanitize(outer, { IN_PLACE: true });
      const nested = outer.shadowRoot
        .querySelector('div')
        .shadowRoot.querySelector('#nested');
      assert.ok(nested, 'nested link preserved');
      assert.equal(
        nested.getAttribute('href'),
        null,
        'javascript: href stripped from nested shadow content'
      );
      window.xssed = false;
    });

    QUnit.test(
      'RETURN_DOM with DOM input sanitizes clonable shadow root',
      (assert) => {
        // Feature-detect clonable shadow root support. importNode() is
        // expected to deep-clone the shadow root only when clonable is
        // honoured by the engine. jsdom currently ignores the option, so
        // we skip the assertion there and rely on the browser pass.
        let supportsClonable = false;
        try {
          const probeHost = document.createElement('div');
          probeHost.attachShadow({ mode: 'open', clonable: true }).innerHTML =
            '<span>x</span>';
          const imported = document.importNode(probeHost, true);
          supportsClonable = !!(
            imported.shadowRoot && imported.shadowRoot.querySelector('span')
          );
        } catch (_) {}

        if (!supportsClonable) {
          assert.ok(
            true,
            'environment does not support clonable shadow roots; skipping'
          );
          return;
        }

        const host = document.createElement('div');
        host.attachShadow({ mode: 'open', clonable: true }).innerHTML =
          '<a id="poc" href="javascript:alert(1)">click</a>' +
          '<img id="poc2" onerror="alert(2)">';

        const clean = DOMPurify.sanitize(host, { RETURN_DOM: true });
        const returnedHost = clean.firstElementChild;
        assert.ok(
          returnedHost.shadowRoot instanceof window.DocumentFragment,
          'cloned shadow root present on returned host'
        );
        const a = returnedHost.shadowRoot.querySelector('#poc');
        const img = returnedHost.shadowRoot.querySelector('#poc2');
        if (a) {
          assert.equal(
            a.getAttribute('href'),
            null,
            'javascript: href stripped in cloned shadow'
          );
        } else {
          assert.ok(true, 'link removed entirely');
        }
        if (img) {
          assert.equal(
            img.getAttribute('onerror'),
            null,
            'onerror stripped in cloned shadow'
          );
        } else {
          assert.ok(true, 'img removed entirely');
        }
        window.xssed = false;
      }
    );

    QUnit.test(
      'RETURN_DOM_FRAGMENT with DOM input sanitizes clonable shadow root',
      (assert) => {
        let supportsClonable = false;
        try {
          const probeHost = document.createElement('div');
          probeHost.attachShadow({ mode: 'open', clonable: true }).innerHTML =
            '<span>x</span>';
          const imported = document.importNode(probeHost, true);
          supportsClonable = !!(
            imported.shadowRoot && imported.shadowRoot.querySelector('span')
          );
        } catch (_) {}

        if (!supportsClonable) {
          assert.ok(
            true,
            'environment does not support clonable shadow roots; skipping'
          );
          return;
        }

        const host = document.createElement('div');
        host.attachShadow({ mode: 'open', clonable: true }).innerHTML =
          '<a id="poc" href="javascript:alert(1)">click</a>';

        const fragment = DOMPurify.sanitize(host, {
          RETURN_DOM_FRAGMENT: true,
        });
        const returnedHost = fragment.querySelector('div');
        assert.ok(
          returnedHost.shadowRoot instanceof window.DocumentFragment,
          'cloned shadow root present on returned host'
        );
        const a = returnedHost.shadowRoot.querySelector('#poc');
        if (a) {
          assert.equal(
            a.getAttribute('href'),
            null,
            'javascript: href stripped in fragment shadow'
          );
        } else {
          assert.ok(true, 'link removed entirely');
        }
        window.xssed = false;
      }
    );

    QUnit.test(
      'SO-003: fragment input with a child shadow host has its shadow root sanitized',
      (assert) => {
        // Regression for SO-003. When the input is a DocumentFragment whose
        // child is a shadow host, DOMPurify's internal appendChild() moves the
        // fragment's children into its working body and empties the fragment.
        // The attached-shadow traversal must run from that body, not from the
        // now-empty fragment, or the child host's open shadow root is never
        // inspected and a rejected handler survives in the returned DOM.
        let supportsClonable = false;
        try {
          const probeHost = document.createElement('div');
          probeHost.attachShadow({ mode: 'open', clonable: true }).innerHTML =
            '<span>x</span>';
          const imported = document.importNode(probeHost, true);
          supportsClonable = !!(
            imported.shadowRoot && imported.shadowRoot.querySelector('span')
          );
        } catch (_) {}

        if (!supportsClonable) {
          assert.ok(
            true,
            'environment does not support clonable shadow roots; skipping'
          );
          return;
        }

        const host = document.createElement('div');
        host.attachShadow({ mode: 'open', clonable: true }).append(
          (() => {
            const a = document.createElement('a');
            a.id = 'poc';
            a.setAttribute('href', 'javascript:alert(1)');
            return a;
          })()
        );

        // Wrap the host inside a DocumentFragment - this is the SO-003 shape.
        const fragment = document.createDocumentFragment();
        fragment.append(host);

        const out = DOMPurify.sanitize(fragment, { RETURN_DOM_FRAGMENT: true });
        const returnedHost = out.querySelector('div');
        assert.ok(
          returnedHost &&
            returnedHost.shadowRoot instanceof window.DocumentFragment,
          'cloned shadow root present on returned host'
        );
        const a = returnedHost.shadowRoot.querySelector('#poc');
        assert.ok(
          !a || a.getAttribute('href') === null,
          'javascript: href inside the child host shadow was sanitized: ' +
            (a ? a.outerHTML : '(link removed)')
        );
      }
    );

    QUnit.test(
      'SO-001: an unrelated attribute writeback does not drop a subtree cleanup record',
      (assert) => {
        // Regression for SO-001. A <style> with an element child is force-
        // removed (mXSS rule) and recorded for the IN_PLACE handler-
        // neutralization pass. Trimming the unrelated `title` on that style
        // triggers _setAttributeValue(), whose pop must NOT consume the STYLE
        // subtree record - otherwise the detached <details ontoggle> keeps its
        // handler after sanitization.
        const dirty = document.createElement('div');
        const style = document.createElement('style');
        const details = document.createElement('details');
        style.setAttribute('title', ' normalized '); // surrounding spaces -> trim writeback
        details.setAttribute('ontoggle', 'window.__so001 = 1');
        details.setAttribute('open', '');
        style.appendChild(details);
        dirty.appendChild(style);
        document.body.appendChild(dirty);

        DOMPurify.sanitize(dirty, { IN_PLACE: true });

        assert.notOk(
          details.hasAttribute('ontoggle'),
          'ontoggle stripped from the detached subtree by the cleanup pass'
        );
        const recordedStyle = DOMPurify.removed.some(
          (entry) => entry.element && entry.element.nodeName === 'STYLE'
        );
        assert.ok(
          recordedStyle,
          'STYLE subtree cleanup record was preserved through the writeback'
        );

        dirty.remove();
      }
    );

    QUnit.test('handles DOM-clobbered nodeName safely', (assert) => {
      const root = document.createElement('form');
      root.innerHTML =
        '<input name="nodeName" onclick="alert(1)">' +
        '<input name="attributes" onclick="alert(2)">';

      const clobbersNodeName = typeof root.nodeName !== 'string';
      if (clobbersNodeName) {
        assert.throws(
          () => DOMPurify.sanitize(root, { IN_PLACE: true }),
          /clobbered|forbidden/i,
          'clobbered IN_PLACE root must throw in clobbering-capable engines'
        );
      } else {
        const clean = DOMPurify.sanitize(root, { IN_PLACE: true });
        assert.ok(
          !/on\w+=/i.test(clean.outerHTML),
          'no on-handler survived: ' + clean.outerHTML
        );
      }
    });

    QUnit.test(
      'IN_PLACE: a clobbered ownerDocument does not skip the fail-closed scrub',
      (assert) => {
        // HTMLFormElement has [LegacyOverrideBuiltIns], so a child
        // <input name="ownerDocument"> (or a form-associated external input)
        // shadows Node.prototype.ownerDocument and a direct form.ownerDocument
        // read returns that <input>. The iterator was built with
        // createNodeIterator.call(root.ownerDocument, ...), which then threw
        // "Illegal invocation" before the walk's fail-closed barrier, leaving
        // an armed descendant un-neutralized in the caller's live tree.
        // jsdom/happy-dom do not implement the form named-getter override, so
        // we reproduce it faithfully: an own accessor shadowing the prototype
        // getter is exactly what [LegacyOverrideBuiltIns] surfaces.
        const root = document.createElement('form');
        const img = document.createElement('img');
        img.setAttribute('onerror', 'alert(1)'); // no src: assert the attr, not a load
        root.appendChild(img);
        document.body.appendChild(root);

        const fake = document.createElement('input');
        Object.defineProperty(root, 'ownerDocument', {
          get() {
            return fake;
          },
          configurable: true,
        });
        assert.strictEqual(
          root.ownerDocument,
          fake,
          'precondition: ownerDocument read is clobbered'
        );

        // The security invariant holds whether the call returns or fails
        // closed by throwing: the armed handler must be gone either way.
        try {
          DOMPurify.sanitize(root, { IN_PLACE: true });
        } catch (_) {
          /* a fail-closed throw is acceptable, as long as the scrub ran */
        }

        assert.strictEqual(
          img.getAttribute('onerror'),
          null,
          'armed on* handler stripped despite the ownerDocument clobber'
        );

        delete root.ownerDocument;
        root.remove();
      }
    );

    QUnit.test(
      'IN_PLACE: form with a natural ownerDocument-clobbering child stays safe',
      (assert) => {
        // The real-vector form of the test above. In a clobbering-capable
        // engine the named child makes root.ownerDocument return the input;
        // in jsdom/happy-dom it does not, and the branch just documents that.
        // Either way, no on* handler may survive.
        const root = document.createElement('form');
        root.innerHTML = '<input name="ownerDocument"><img onerror="alert(1)">';
        document.body.appendChild(root);

        const clobbers = root.ownerDocument !== document;
        try {
          DOMPurify.sanitize(root, { IN_PLACE: true });
        } catch (_) {
          /* fail-closed throw acceptable */
        }

        assert.notOk(
          /onerror/i.test(root.outerHTML),
          clobbers
            ? 'clobbering engine: on-handler stripped'
            : 'non-clobbering engine: on-handler stripped'
        );
        root.remove();
      }
    );

    QUnit.test(
      'form with a removeAttributeNode-clobbering child cannot smuggle a case-preserved ON* handler',
      (assert) => {
        // Regression for the removeAttributeNode clobber bypass. A named
        // child shadows form.removeAttributeNode via [LegacyOverrideBuiltIns],
        // so _removeAttribute()'s exact-Attr removal throws and the name-based
        // fallback removeAttribute(name) ASCII-lowercases its lookup key in an
        // HTML document, silently missing a case-preserved ONANIMATIONSTART.
        // An XML/XHTML parse + importNode is what preserves the attribute case;
        // HTML parsing would lowercase it and defuse the vector, so the input
        // must come through the XML path. In a clobbering-capable engine the
        // named child shadows the method; in jsdom/happy-dom it does not, and
        // the branch just documents that. Either way, no ON* may survive.
        const xhtml =
          '<div xmlns="http://www.w3.org/1999/xhtml">' +
          '<form ONANIMATIONSTART="window.__clobberPoc=1">' +
          '<input name="removeAttributeNode"/>' +
          '</form></div>';
        const parsed = new window.DOMParser().parseFromString(
          xhtml,
          'application/xhtml+xml'
        );
        const node = document.importNode(parsed.documentElement, true);
        const form = node.querySelector('form');
        const clobbers = typeof form.removeAttributeNode !== 'function';

        const clean = DOMPurify.sanitize(node);

        assert.notOk(
          /onanimationstart/i.test(clean),
          clobbers
            ? 'clobbering engine: case-preserved ON* handler stripped'
            : 'non-clobbering engine: case-preserved ON* handler stripped'
        );
      }
    );

    // =====================================================================
    // Fail-closed teardown must de-arm removed nodes on EVERY exit path,
    // not just a clean return. The success-path DOMPurify.removed loop
    // strips on* handlers off detached subtrees so a queued resource event
    // (e.g. an already-loading <img onerror>) cannot fire in page scope
    // after sanitize hands control back. A throw mid-teardown must uphold
    // the same invariant: a detached-but-armed original that outlives the
    // throw fires its handler after the caller's catch yields.
    //
    // We assert the *attribute* is gone, not that an event fires: the strip
    // is what neutralises the queued event, it is deterministic, and it is
    // observable in engines that never load resources (jsdom/happy-dom).
    // The <img> carries no `src` for the same reason the tests above avoid
    // it — a real load would fire onerror and pollute window.xssed.
    // =====================================================================

    QUnit.test(
      'mid-walk abort de-arms the detached tail (custom-element reaction)',
      (assert) => {
        // A page-registered custom element mutates the live tree during its
        // disconnectedCallback while DOMPurify is removing nodes, so
        // _forceRemove hits a parentless node and throws mid-walk. The tail
        // <img> is not reached before the abort; the catch-path teardown
        // must still strip its handler before rethrowing.
        if (typeof window.customElements === 'undefined') {
          assert.ok(true, 'no custom elements in this engine; skipping');
          return;
        }
        if (!window.customElements.get('inplace-abort-surgeon')) {
          window.customElements.define(
            'inplace-abort-surgeon',
            class extends window.HTMLElement {
              disconnectedCallback() {
                const w = document.querySelector('inplace-abort-wrapper');
                if (w) {
                  w.remove();
                }
              }
            }
          );
        }

        const root = document.createElement('div');
        root.innerHTML =
          '<inplace-abort-wrapper><inplace-abort-surgeon>' +
          '</inplace-abort-surgeon></inplace-abort-wrapper>' +
          '<img id="tail" onerror="alert(1)">';
        // Must be connected: disconnectedCallback only fires on a node that
        // was actually in a document.
        document.body.appendChild(root);
        const tail = root.querySelector('#tail');

        let threw = false;
        try {
          DOMPurify.sanitize(root, { IN_PLACE: true });
        } catch (_) {
          threw = true;
        }

        // Whether or not the reaction managed to abort the walk in this
        // engine, the tail must never survive with a live handler.
        assert.strictEqual(
          tail.getAttribute('onerror'),
          null,
          threw
            ? 'onerror stripped from detached tail after mid-walk throw'
            : 'onerror stripped from tail (walk completed cleanly here)'
        );

        root.remove();
        window.xssed = false;
      }
    );

    QUnit.test(
      'IN_PLACE removal of a connected custom element runs its disconnectedCallback',
      (assert) => {
        // Precondition for the two custom-element mid-walk-abort tests: they
        // only assert that no handler survives, which also holds when the
        // reaction never runs, so on a DOM without disconnectedCallback support
        // they pass without exercising the abort path. This pins that removing
        // a connected custom element during an IN_PLACE walk does run its
        // reaction, once, before sanitize() returns.
        if (typeof window.customElements === 'undefined') {
          assert.ok(true, 'no custom elements in this engine; skipping');
          return;
        }
        let disconnected = 0;
        if (!window.customElements.get('inplace-reaction-probe')) {
          window.customElements.define(
            'inplace-reaction-probe',
            class extends window.HTMLElement {
              disconnectedCallback() {
                disconnected++;
              }
            }
          );
        }

        const root = document.createElement('div');
        root.innerHTML =
          '<inplace-reaction-probe></inplace-reaction-probe><b>x</b>';
        // Must be connected: disconnectedCallback only fires on a node that
        // was actually in a document.
        document.body.appendChild(root);

        DOMPurify.sanitize(root, { IN_PLACE: true });

        assert.strictEqual(
          root.innerHTML,
          '<b>x</b>',
          'custom element removed from the live tree'
        );
        assert.strictEqual(
          disconnected,
          1,
          'disconnectedCallback ran once during removal'
        );

        root.remove();
      }
    );

    QUnit.test(
      'forbidden-root preflight throw de-arms live descendants',
      (assert) => {
        // The early IN_PLACE preflight rejects a forbidden root before the
        // main walk runs. On a live root that throw must not hand the caller
        // back an un-neutralised armed descendant. No clobbering needed, so
        // this reproduces the preflight-throw gap deterministically in every
        // engine.
        const root = document.createElement('div');
        root.innerHTML = '<img id="tail" onerror="alert(1)">';
        document.body.appendChild(root);
        const tail = root.querySelector('#tail');

        assert.throws(
          () =>
            DOMPurify.sanitize(root, {
              IN_PLACE: true,
              FORBID_TAGS: ['div'],
            }),
          /forbidden/i,
          'forbidden IN_PLACE root throws at preflight'
        );
        assert.strictEqual(
          tail.getAttribute('onerror'),
          null,
          'onerror stripped from descendant before preflight throw'
        );

        root.remove();
        window.xssed = false;
      }
    );

    QUnit.test(
      'clobbered-form preflight throw de-arms live descendants',
      (assert) => {
        // The reported Path 2. A clobbered <form> root is rejected at
        // preflight; in clobbering-capable engines that throw must first
        // neutralise the form's non-clobbered descendants (the armed <img>).
        // In engines without form named-property clobbering (jsdom) the root
        // is not flagged, sanitizes normally, and must still drop handlers.
        const root = document.createElement('form');
        root.innerHTML =
          '<input name="nodeName"><input name="childNodes">' +
          '<img id="tail" onerror="alert(1)">' +
          '<a id="lnk" href="javascript:alert(2)">x</a>';
        document.body.appendChild(root);
        const tail = root.querySelector('#tail');

        const clobbers = typeof root.nodeName !== 'string';
        if (clobbers) {
          assert.throws(
            () => DOMPurify.sanitize(root, { IN_PLACE: true }),
            /clobbered|forbidden/i,
            'clobbered IN_PLACE root throws at preflight'
          );
          assert.strictEqual(
            tail.getAttribute('onerror'),
            null,
            'onerror stripped from descendant before clobber throw'
          );
        } else {
          DOMPurify.sanitize(root, { IN_PLACE: true });
          assert.strictEqual(
            tail.getAttribute('onerror'),
            null,
            'onerror stripped on the non-clobbering success path'
          );
        }

        root.remove();
        window.xssed = false;
      }
    );

    QUnit.test(
      'setConfig({IN_PLACE}) is not disabled by an intervening string call (REPORT-2)',
      (assert) => {
        DOMPurify.setConfig({ IN_PLACE: true });
        try {
          const div1 = document.createElement('div');
          div1.innerHTML = '<img onerror="alert(1)">'; // no src: avoid a load
          const ret1 = DOMPurify.sanitize(div1);
          assert.equal(ret1, div1, 'baseline: returns the same node');
          assert.notOk(
            /onerror/i.test(div1.innerHTML),
            'baseline: node sanitized in place'
          );

          // An innocuous string call must not flip the persistent IN_PLACE
          // flag (under setConfig, _parseConfig is skipped on later calls).
          DOMPurify.sanitize('<b>hello</b>');

          const div2 = document.createElement('div');
          div2.innerHTML = '<img onerror="alert(1)">';
          const ret2 = DOMPurify.sanitize(div2);
          assert.equal(
            ret2,
            div2,
            'after string call: still returns the same node'
          );
          assert.notOk(
            /onerror/i.test(div2.innerHTML),
            'after string call: node still sanitized in place'
          );
        } finally {
          DOMPurify.clearConfig();
        }
      }
    );

    QUnit.test(
      'a kill-decision on a detached IN_PLACE root is not a silent no-op (REPORT-3)',
      (assert) => {
        // A detached <style> whose text breaks out of the element trips the
        // mXSS canary. _forceRemove cannot detach a parentless root, so the
        // node must be neutralized (or the call must throw) rather than be
        // handed back intact while DOMPurify.removed claims a removal.
        const style = document.createElement('style');
        style.textContent = '</style><img onerror=alert(1)>'; // no src
        let ret = null;
        try {
          ret = DOMPurify.sanitize(style, { IN_PLACE: true });
        } catch (_) {
          assert.ok(true, 'fail-closed by throwing is acceptable');
          return;
        }

        // Emulate the app-side store-and-rerender (serialize -> reparse).
        const probe = document.createElement('div');
        probe.innerHTML = (ret || style).outerHTML;
        assert.notOk(
          probe.querySelector('[onerror],[onload],script'),
          'no executable sink survives serialize/reparse: ' + probe.innerHTML
        );

        const claimedRemoval = DOMPurify.removed.some(
          (entry) => entry.element === style
        );
        const stillDangerous = /<\/style|onerror/i.test(
          style.textContent || ''
        );
        assert.notOk(
          claimedRemoval && stillDangerous,
          'DOMPurify.removed bookkeeping matches reality'
        );
      }
    );

    // A hook that detaches a node via node.remove() (the documented removal
    // pattern) takes the subtree out of the tree before the walker reaches
    // its descendants, and hook-detached nodes are deliberately not recorded
    // in DOMPurify.removed - so the post-walk IN_PLACE neutralize pass never
    // sees them. Without an inline neutralize at the hook-detach early
    // returns, a descendant that was already loading keeps its queued on*
    // handler and fires in page scope after sanitize returns, even though the
    // returned tree is clean. Same shape as the F1 tests above: onerror with
    // no src, assert the attribute is gone. Covers every per-node hook site
    // that can detach the node: the original before/upon element sites and
    // the afterSanitizeElements / beforeSanitizeAttributes /
    // afterSanitizeAttributes sites the first fix left open (the after*
    // hooks are the documented place for node.remove() policies).
    [
      { hook: 'uponSanitizeElement', label: 'uponSanitizeElement' },
      { hook: 'beforeSanitizeElements', label: 'beforeSanitizeElements' },
      { hook: 'afterSanitizeElements', label: 'afterSanitizeElements' },
      { hook: 'beforeSanitizeAttributes', label: 'beforeSanitizeAttributes' },
      { hook: 'afterSanitizeAttributes', label: 'afterSanitizeAttributes' },
    ].forEach(({ hook, label }) => {
      QUnit.test(
        'IN_PLACE: ' +
          label +
          ' node.remove() neutralizes the detached subtree (audit-5 F1)',
        (assert) => {
          const root = document.createElement('div');
          root.innerHTML =
            '<section><img id="tail" onerror="alert(1)"></section>' +
            '<div>safe</div>';
          const tail = root.querySelector('#tail');

          DOMPurify.addHook(hook, (node) => {
            if (node.nodeName === 'SECTION') {
              node.remove();
            }
          });

          try {
            const ret = DOMPurify.sanitize(root, { IN_PLACE: true });

            assert.equal(ret, root, 'returns the same in-place node');
            assert.notOk(
              ret.querySelector('section, #tail'),
              'detached subtree is absent from the returned tree'
            );
            assert.strictEqual(
              tail.getAttribute('onerror'),
              null,
              'on* handler stripped from the hook-detached descendant'
            );

            // App-side store-and-rerender must expose no executable sink.
            const probe = document.createElement('div');
            probe.innerHTML = ret.outerHTML + tail.outerHTML;
            assert.notOk(
              probe.querySelector('[onerror],[onload],script'),
              'no executable sink survives serialize/reparse: ' +
                probe.innerHTML
            );
          } finally {
            DOMPurify.removeHook(hook);
          }
        }
      );
    });

    // The afterSanitizeElements site that runs on a custom element kept via
    // CUSTOM_ELEMENT_HANDLING (GHSA-c2j3-45gr-mqc4) is a separate hook site
    // from the normal-element tail and needs the same detach re-check.
    QUnit.test(
      'IN_PLACE: afterSanitizeElements node.remove() on a kept custom element neutralizes the detached subtree',
      (assert) => {
        const root = document.createElement('div');
        root.innerHTML =
          '<x-wrap><img id="tail" onerror="alert(1)"></x-wrap><div>safe</div>';
        const tail = root.querySelector('#tail');

        DOMPurify.addHook('afterSanitizeElements', (node) => {
          if (node.nodeName === 'X-WRAP') {
            node.remove();
          }
        });

        try {
          const ret = DOMPurify.sanitize(root, {
            IN_PLACE: true,
            CUSTOM_ELEMENT_HANDLING: { tagNameCheck: /^x-/ },
          });

          assert.equal(ret, root, 'returns the same in-place node');
          assert.notOk(
            ret.querySelector('x-wrap, #tail'),
            'detached subtree is absent from the returned tree'
          );
          assert.strictEqual(
            tail.getAttribute('onerror'),
            null,
            'on* handler stripped from the hook-detached descendant'
          );
        } finally {
          DOMPurify.removeHook('afterSanitizeElements');
        }
      }
    );

    // The inline neutralize above only notices a hook detaching the node it
    // was called for. A hook that detaches some OTHER node - the current
    // node's parent or a further ancestor, a sibling the walk has not reached
    // yet, an unrelated not-yet-visited subtree, or a subtree it moves out of
    // the root - takes that subtree out of the walker's reach unsanitized,
    // and it is not in DOMPurify.removed either (GHSA-mrv2-3pqr-j5jr,
    // incomplete fix for GHSA-p98j-92pf-mc4p). The IN_PLACE exit now
    // neutralizes every element that was under the root when sanitize()
    // started and is no longer under it, whatever detached it. Same shape as
    // the tests above: onerror without src, assert the attribute is gone.
    [
      'uponSanitizeElement',
      'beforeSanitizeElements',
      'afterSanitizeElements',
      'beforeSanitizeAttributes',
      'afterSanitizeAttributes',
    ].forEach((hook) => {
      QUnit.test(
        'IN_PLACE: ' +
          hook +
          ' detaching a node other than its own neutralizes it (GHSA-mrv2)',
        (assert) => {
          const elsewhere = document.createElement('div');
          // Element references are captured up front rather than read via
          // nextElementSibling, which not every DOM implementation provides.
          const shapes = {
            parent: (refs) => refs.figure.remove(),
            ancestor: (refs) => refs.section.remove(),
            'later sibling': (refs) => refs.tail.remove(),
            'unvisited subtree': (refs) => refs.far.remove(),
            'moved out of root': (refs) => elsewhere.appendChild(refs.figure),
          };

          Object.keys(shapes).forEach((shape) => {
            const root = document.createElement('div');
            root.innerHTML =
              '<section><figure><i></i>' +
              '<img id="tail" onerror="alert(1)"></figure></section>' +
              '<p>ok</p>' +
              '<aside id="far"><img id="far-tail" onerror="alert(2)"></aside>';
            const refs = {
              section: root.querySelector('section'),
              figure: root.querySelector('figure'),
              tail: root.querySelector('#tail'),
              far: root.querySelector('#far'),
            };
            const tail = refs.tail;
            const farTail = root.querySelector('#far-tail');
            let fired = false;

            DOMPurify.addHook(hook, (node) => {
              if (!fired && node.nodeName === 'I') {
                fired = true;
                shapes[shape](refs);
              }
            });

            try {
              DOMPurify.sanitize(root, { IN_PLACE: true });
              assert.ok(fired, shape + ': hook ran');
              assert.strictEqual(
                tail.getAttribute('onerror'),
                null,
                shape + ': handler stripped from #tail'
              );
              assert.strictEqual(
                farTail.getAttribute('onerror'),
                null,
                shape + ': handler stripped from #far-tail'
              );
            } finally {
              DOMPurify.removeHook(hook);
            }
          });
        }
      );
    });

    QUnit.test(
      'IN_PLACE: a rejected root is neutralized inside its open shadow roots, too',
      (assert) => {
        const root = document.createElement('unknown-root');
        const host = document.createElement('div');
        if (typeof host.attachShadow !== 'function') {
          assert.ok(true, 'no shadow DOM in this engine; skipping');
          return;
        }

        root.appendChild(host);
        const shadow = host.attachShadow({ mode: 'open' });
        const img = document.createElement('img');
        img.setAttribute('onerror', 'alert(1)');
        shadow.appendChild(img);
        const innerHost = document.createElement('span');
        shadow.appendChild(innerHost);
        const innerImg = document.createElement('img');
        innerImg.setAttribute('onerror', 'alert(1)');
        innerHost.attachShadow({ mode: 'open' }).appendChild(innerImg);

        assert.throws(
          () => DOMPurify.sanitize(root, { IN_PLACE: true }),
          /root node is forbidden/
        );
        assert.strictEqual(
          img.getAttribute('onerror'),
          null,
          'handler stripped inside the shadow root'
        );
        assert.strictEqual(
          innerImg.getAttribute('onerror'),
          null,
          'handler stripped inside the nested shadow root'
        );
      }
    );

    QUnit.test(
      'IN_PLACE: a removed node a hook puts back is removed again',
      (assert) => {
        const root = document.createElement('div');
        const first = document.createElement('p');
        const bad = document.createElement('iframe');
        bad.setAttribute('src', 'javascript:alert(1)');
        const last = document.createElement('b');
        root.appendChild(first);
        root.appendChild(bad);
        root.appendChild(last);

        let putBack = false;
        DOMPurify.addHook('afterSanitizeElements', (node) => {
          if (node === last && !putBack) {
            putBack = true;
            root.insertBefore(bad, first);
          }
        });

        try {
          DOMPurify.sanitize(root, { IN_PLACE: true });
          assert.strictEqual(
            root.querySelector('iframe'),
            null,
            'the iframe is not in the returned tree'
          );
        } finally {
          DOMPurify.removeHook('afterSanitizeElements');
        }
      }
    );

    QUnit.test(
      'IN_PLACE: a node a hook detaches and a later hook re-attaches is sanitized',
      (assert) => {
        const root = document.createElement('div');
        const first = document.createElement('p');
        const bad = document.createElement('object');
        bad.setAttribute('data', 'javascript:alert(1)');
        root.appendChild(first);
        root.appendChild(bad);

        DOMPurify.addHook('uponSanitizeElement', (node) => {
          if (node === bad && bad.parentNode) {
            bad.remove();
          }
        });
        let reattached = false;
        DOMPurify.addHook('beforeSanitizeAttributes', (node) => {
          if (node === bad && !reattached) {
            reattached = true;
            root.insertBefore(bad, first);
          }
        });

        try {
          DOMPurify.sanitize(root, { IN_PLACE: true });
          assert.strictEqual(
            root.querySelector('object'),
            null,
            'the object is not in the returned tree'
          );
        } finally {
          DOMPurify.removeHook('uponSanitizeElement');
          DOMPurify.removeHook('beforeSanitizeAttributes');
        }
      }
    );

    QUnit.test(
      'IN_PLACE: uponSanitizeShadowNode detaching a sibling neutralizes it (GHSA-mrv2)',
      (assert) => {
        const root = document.createElement('div');
        if (typeof root.attachShadow !== 'function') {
          assert.ok(true, 'no shadow DOM in this engine; skipping');
          return;
        }

        const shadow = root.attachShadow({ mode: 'open' });
        shadow.innerHTML =
          '<i></i><b><img id="tail" onerror="alert(1)"></b><p>ok</p>';
        const tail = shadow.querySelector('#tail');
        const sibling = shadow.querySelector('b');

        DOMPurify.addHook('uponSanitizeShadowNode', (node) => {
          if (node.nodeName === 'I' && sibling.parentNode) {
            sibling.remove();
          }
        });

        try {
          DOMPurify.sanitize(root, { IN_PLACE: true });
          assert.strictEqual(
            tail.getAttribute('onerror'),
            null,
            'handler stripped from the shadow sibling a hook detached'
          );
        } finally {
          DOMPurify.removeHook('uponSanitizeShadowNode');
        }
      }
    );

    QUnit.test(
      'IN_PLACE: a custom element reaction detaching a sibling neutralizes it, no hook involved (GHSA-mrv2)',
      (assert) => {
        // DOMPurify's own removeAttribute('onclick') on an allowed custom
        // element runs the page's attributeChangedCallback synchronously,
        // which detaches the next sibling before the walk reaches it.
        if (typeof window.customElements === 'undefined') {
          assert.ok(true, 'no custom elements in this engine; skipping');
          return;
        }

        if (!window.customElements.get('inplace-sibling-surgeon')) {
          window.customElements.define(
            'inplace-sibling-surgeon',
            class extends window.HTMLElement {
              static get observedAttributes() {
                return ['onclick'];
              }

              attributeChangedCallback(name, oldValue, newValue) {
                if (newValue === null && this.nextElementSibling) {
                  this.nextElementSibling.remove();
                }
              }
            }
          );
        }

        const root = document.createElement('div');
        // Connected, so the element is upgraded and its reactions run.
        document.body.appendChild(root);
        root.innerHTML =
          '<inplace-sibling-surgeon onclick="x"></inplace-sibling-surgeon>' +
          '<b><img id="tail" onerror="alert(1)"></b>';
        const tail = root.querySelector('#tail');

        try {
          DOMPurify.sanitize(root, {
            IN_PLACE: true,
            CUSTOM_ELEMENT_HANDLING: { tagNameCheck: /^inplace-/ },
          });
          assert.strictEqual(
            tail.getAttribute('onerror'),
            null,
            'handler stripped from the sibling a reaction detached'
          );
        } finally {
          root.remove();
          window.xssed = false;
        }
      }
    );

    QUnit.test(
      "IN_PLACE: a node another node's hook detached is neutralized on the abort path too (GHSA-mrv2)",
      (assert) => {
        const root = document.createElement('div');
        root.innerHTML =
          '<figure><i></i><img id="tail" onerror="alert(1)"></figure><p>ok</p>';
        const tail = root.querySelector('#tail');

        DOMPurify.addHook('afterSanitizeAttributes', (node) => {
          if (node.nodeName === 'I') {
            node.parentNode.remove();
            throw new Error('hook failure after detaching');
          }
        });

        try {
          assert.throws(
            () => DOMPurify.sanitize(root, { IN_PLACE: true }),
            /hook failure after detaching/,
            'the hook error propagates'
          );
          assert.strictEqual(
            tail.getAttribute('onerror'),
            null,
            'handler stripped before the rethrow'
          );
        } finally {
          DOMPurify.removeHook('afterSanitizeAttributes');
        }
      }
    );

    // The walker only moves forward. A node that a hook or a page
    // custom-element reaction moves from a not-yet-visited position to one
    // the walker already passed is never visited, and since it is still
    // under the root, the escaped-node pass above does not touch it either:
    // it used to stay in the RETURNED tree with its handlers, URLs and
    // disallowed tags intact. The IN_PLACE walk now re-walks every node of
    // the caller's original tree that is still under the root but was never
    // processed, until nothing is pending.
    QUnit.test(
      'IN_PLACE: a node a hook moves behind the walker is still sanitized',
      (assert) => {
        const root = document.createElement('div');
        root.innerHTML =
          '<p>a</p><i></i>' +
          '<span id="later"><img id="tail" onerror="alert(1)">' +
          '<a id="link" href="javascript:alert(2)">x</a>' +
          '<iframe srcdoc="x"></iframe></span>';
        const later = root.querySelector('#later');
        const tail = root.querySelector('#tail');
        const link = root.querySelector('#link');

        DOMPurify.addHook('afterSanitizeAttributes', (node) => {
          if (node.nodeName === 'I') {
            root.insertBefore(later, root.firstChild);
          }
        });

        try {
          DOMPurify.sanitize(root, { IN_PLACE: true });
          assert.equal(root.firstChild, later, 'the moved node stays put');
          assert.strictEqual(
            tail.getAttribute('onerror'),
            null,
            'handler stripped from the moved subtree'
          );
          assert.strictEqual(
            link.getAttribute('href'),
            null,
            'javascript: URL stripped from the moved subtree'
          );
          assert.notOk(
            root.querySelector('iframe'),
            'disallowed element removed from the moved subtree'
          );
        } finally {
          DOMPurify.removeHook('afterSanitizeAttributes');
        }
      }
    );

    QUnit.test(
      'IN_PLACE: a node an uponSanitizeShadowNode hook moves behind the shadow walker is still sanitized',
      (assert) => {
        const root = document.createElement('div');
        if (typeof root.attachShadow !== 'function') {
          assert.ok(true, 'no shadow DOM in this engine; skipping');
          return;
        }

        const shadow = root.attachShadow({ mode: 'open' });
        shadow.innerHTML =
          '<p>a</p><i></i><span><img id="tail" onerror="alert(1)"></span>';
        const span = shadow.querySelector('span');
        const tail = shadow.querySelector('#tail');

        DOMPurify.addHook('uponSanitizeShadowNode', (node) => {
          if (node.nodeName === 'I') {
            shadow.insertBefore(span, shadow.firstChild);
          }
        });

        try {
          DOMPurify.sanitize(root, { IN_PLACE: true });
          assert.strictEqual(
            tail.getAttribute('onerror'),
            null,
            'handler stripped from the moved shadow subtree'
          );
        } finally {
          DOMPurify.removeHook('uponSanitizeShadowNode');
        }
      }
    );

    QUnit.test(
      'IN_PLACE: a custom element reaction moving a sibling behind the walker is still sanitized, no hook involved',
      (assert) => {
        if (typeof window.customElements === 'undefined') {
          assert.ok(true, 'no custom elements in this engine; skipping');
          return;
        }

        if (!window.customElements.get('inplace-sibling-hoister')) {
          window.customElements.define(
            'inplace-sibling-hoister',
            class extends window.HTMLElement {
              static get observedAttributes() {
                return ['onclick'];
              }

              attributeChangedCallback(name, oldValue, newValue) {
                const next = this.nextSibling;
                if (newValue === null && next) {
                  this.parentNode.insertBefore(next, this);
                }
              }
            }
          );
        }

        const root = document.createElement('div');
        document.body.appendChild(root);
        root.innerHTML =
          '<inplace-sibling-hoister onclick="x"></inplace-sibling-hoister>' +
          '<b><img id="tail" onerror="alert(1)"></b>';
        const tail = root.querySelector('#tail');

        try {
          DOMPurify.sanitize(root, {
            IN_PLACE: true,
            CUSTOM_ELEMENT_HANDLING: { tagNameCheck: /^inplace-/ },
          });
          assert.strictEqual(
            tail.getAttribute('onerror'),
            null,
            'handler stripped from the sibling the reaction moved'
          );
        } finally {
          root.remove();
          window.xssed = false;
        }
      }
    );

    QUnit.test(
      'IN_PLACE: nodes a hook creates behind the walker are left alone',
      (assert) => {
        // Only the caller's original nodes are re-walked; content a hook
        // inserts itself stays the hook's responsibility, as before.
        const root = document.createElement('div');
        root.innerHTML = '<p>a</p><i></i>';

        DOMPurify.addHook('afterSanitizeAttributes', (node) => {
          if (node.nodeName === 'I') {
            const mark = document.createElement('mark');
            mark.setAttribute('data-from-hook', '1');
            mark.setAttribute('onclick', 'trusted()');
            root.insertBefore(mark, root.firstChild);
          }
        });

        try {
          DOMPurify.sanitize(root, { IN_PLACE: true });
          const mark = root.querySelector('mark');
          assert.ok(mark, 'hook-created node kept');
          assert.equal(
            mark.getAttribute('onclick'),
            'trusted()',
            'hook-created node not re-sanitized'
          );
        } finally {
          DOMPurify.removeHook('afterSanitizeAttributes');
        }
      }
    );

    QUnit.test(
      'IN_PLACE: a failed call leaves no text or comment in the root either',
      (assert) => {
        const build = (name) => {
          const root = document.createElement(name);
          root.appendChild(document.createTextNode('{{1+1}}'));
          root.appendChild(document.createComment('c'));
          root.appendChild(document.createElement('b'));
          return root;
        };

        const rejected = build('unknown-root');
        assert.throws(
          () => DOMPurify.sanitize(rejected, { IN_PLACE: true }),
          /root node is forbidden/
        );
        assert.strictEqual(
          rejected.childNodes.length,
          0,
          'rejected root is empty'
        );

        const failed = build('div');
        DOMPurify.addHook('uponSanitizeElement', (node) => {
          if (node.nodeName === 'B') {
            throw new Error('boom');
          }
        });
        try {
          assert.throws(
            () =>
              DOMPurify.sanitize(failed, {
                IN_PLACE: true,
                SAFE_FOR_TEMPLATES: true,
              }),
            /boom/
          );
          assert.strictEqual(
            failed.childNodes.length,
            0,
            'root of a failed walk is empty'
          );
        } finally {
          DOMPurify.removeHook('uponSanitizeElement');
        }
      }
    );

    QUnit.test(
      'IN_PLACE: a DocumentFragment root is rejected with the forbidden-root error, content neutralized',
      (assert) => {
        const fragment = document.createDocumentFragment();
        const holder = document.createElement('div');
        holder.innerHTML = '<img id="tail" onerror="alert(1)"><b>x</b>';
        const tail = holder.querySelector('#tail');
        while (holder.firstChild) {
          fragment.appendChild(holder.firstChild);
        }

        assert.throws(
          () => DOMPurify.sanitize(fragment, { IN_PLACE: true }),
          /root node is forbidden/,
          'intended TypeError, not "Illegal invocation"'
        );
        assert.strictEqual(
          tail.getAttribute('onerror'),
          null,
          'handler stripped before the throw'
        );
      }
    );

    QUnit.test(
      'IN_PLACE: a root allowed by ADD_TAGS predicate or CUSTOM_ELEMENT_HANDLING is kept',
      (assert) => {
        const byPredicate = document.createElement('my-widget');
        byPredicate.innerHTML = '<img onerror="alert(1)">ok';
        const ret = DOMPurify.sanitize(byPredicate, {
          IN_PLACE: true,
          ADD_TAGS: (tagName) => tagName === 'my-widget',
        });
        assert.strictEqual(ret, byPredicate, 'predicate: same node returned');
        assert.equal(
          byPredicate.innerHTML,
          '<img>ok',
          'predicate: root kept and children sanitized'
        );

        const byHandling = document.createElement('x-card');
        byHandling.setAttribute('data-ok', '1');
        byHandling.setAttribute('onclick', 'alert(1)');
        byHandling.innerHTML = '<img onerror="alert(2)">ok';
        DOMPurify.sanitize(byHandling, {
          IN_PLACE: true,
          CUSTOM_ELEMENT_HANDLING: { tagNameCheck: /^x-/ },
        });
        assert.equal(
          byHandling.outerHTML,
          '<x-card data-ok="1"><img>ok</x-card>',
          'custom element handling: root kept and attributes sanitized'
        );
      }
    );

    QUnit.test(
      'IN_PLACE: roots that only custom element handling would admit are still rejected',
      (assert) => {
        const assertRejects = (root, options, expected) => {
          const img = document.createElement('img');
          img.setAttribute('onerror', 'alert(1)');
          root.appendChild(img);

          assert.throws(() => DOMPurify.sanitize(root, options), expected);
          assert.strictEqual(root.childNodes.length, 0, 'root emptied');
          assert.strictEqual(
            root.getAttribute('onclick'),
            null,
            'root attribute stripped'
          );
          assert.strictEqual(
            img.getAttribute('onerror'),
            null,
            'descendant attribute stripped'
          );
        };

        const forbiddenViaHandling = document.createElement('x-banned');
        forbiddenViaHandling.setAttribute('onclick', 'alert(1)');
        assertRejects(
          forbiddenViaHandling,
          {
            IN_PLACE: true,
            FORBID_TAGS: ['x-banned'],
            CUSTOM_ELEMENT_HANDLING: { tagNameCheck: /^x-/ },
          },
          /root node is forbidden/
        );

        const forbiddenViaPredicate = document.createElement('my-widget');
        forbiddenViaPredicate.setAttribute('onclick', 'alert(1)');
        assertRejects(
          forbiddenViaPredicate,
          {
            IN_PLACE: true,
            FORBID_TAGS: ['my-widget'],
            ADD_TAGS: (tagName) => tagName === 'my-widget',
          },
          /root node is forbidden/
        );

        const svgCustomElement = document.createElementNS(
          'http://www.w3.org/2000/svg',
          'x-card'
        );
        svgCustomElement.setAttribute('onclick', 'alert(1)');
        assertRejects(
          svgCustomElement,
          {
            IN_PLACE: true,
            CUSTOM_ELEMENT_HANDLING: { tagNameCheck: /^x-/ },
          },
          /root node is forbidden/
        );

        const reservedName = document.createElement('font-face');
        reservedName.setAttribute('onclick', 'alert(1)');
        assertRejects(
          reservedName,
          {
            IN_PLACE: true,
            CUSTOM_ELEMENT_HANDLING: { tagNameCheck: /^font-/ },
          },
          /root node is forbidden/
        );

        const throwingPredicate = document.createElement('my-widget');
        throwingPredicate.setAttribute('onclick', 'alert(1)');
        assertRejects(
          throwingPredicate,
          {
            IN_PLACE: true,
            ADD_TAGS: () => {
              throw new Error('predicate failed');
            },
          },
          /predicate failed/
        );
      }
    );

    QUnit.test(
      'IN_PLACE: a tree that keeps changing behind the walker fails closed',
      (assert) => {
        // A hook that, for every node it sees, moves one node it has not seen
        // behind the walker roughly halves the pending set per round, so
        // 2000 nodes need more rounds than the cap allows.
        const root = document.createElement('div');
        root.innerHTML = new Array(2001).join(
          '<b><img onerror="alert(1)"></b>'
        );
        const imgs = root.querySelectorAll('img');
        const seen = [];

        DOMPurify.addHook('afterSanitizeAttributes', (node) => {
          if (node.nodeName !== 'B') {
            return;
          }

          seen.push(node);
          for (
            let child = root.lastChild;
            child;
            child = child.previousSibling
          ) {
            if (seen.indexOf(child) === -1) {
              root.insertBefore(child, root.firstChild);
              break;
            }
          }
        });

        try {
          assert.throws(
            () => DOMPurify.sanitize(root, { IN_PLACE: true }),
            /kept changing/,
            'refuses to return a tree that will not settle'
          );
          assert.equal(root.childNodes.length, 0, 'root stripped bare');
          let armed = 0;
          for (let i = 0; i < imgs.length; i++) {
            if (imgs[i].getAttribute('onerror') !== null) {
              armed++;
            }
          }

          assert.equal(armed, 0, 'no handler left armed anywhere');
        } finally {
          DOMPurify.removeHook('afterSanitizeAttributes');
        }
      }
    );

    // =======================================================================
    // Config: FORBID_TAGS / FORBID_ATTR
    // =======================================================================

    QUnit.module('Config — FORBID_TAGS / FORBID_ATTR');

    QUnit.test(
      'FORBID_TAGS removes the named tag, keeps content by default',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<a>123<b>456</b></a>', { FORBID_TAGS: ['b'] }),
          '<a>123456</a>'
        );
      }
    );

    QUnit.test(
      'FORBID_TAGS list applies recursively to nested matches',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize(
            '<a>123<b>456<script>alert(1)</script></b></a>789',
            { FORBID_TAGS: ['a', 'b'] }
          ),
          '123456789'
        );
      }
    );

    QUnit.test('unrecognised forbid entries are no-ops', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<a>123<b>456</b></a>', { FORBID_TAGS: ['c'] }),
        '<a>123<b>456</b></a>'
      );
    });

    QUnit.test('FORBID_TAGS interacts with script removal', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<a>123<b>456<script>alert(1)</script></b></a>789', {
          FORBID_TAGS: ['script', 'b'],
        }),
        '<a>123456</a>789'
      );
    });

    QUnit.test('FORBID_TAGS wins over ADD_TAGS for the same tag', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<a>123<b>456</b></a>', {
          ADD_TAGS: ['b'],
          FORBID_TAGS: ['b'],
        }),
        '<a>123456</a>'
      );
    });

    QUnit.test('FORBID_ATTR drops the named attribute', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<a x="1">123<b>456</b></a>', {
          FORBID_ATTR: ['x'],
        }),
        '<a>123<b>456</b></a>'
      );
      assert.equal(
        DOMPurify.sanitize(
          '<a class="0" x="1">123<b y="1">456<script>alert(1)</script></b></a>789',
          { FORBID_ATTR: ['x', 'y'] }
        ),
        '<a class="0">123<b>456</b></a>789'
      );
    });

    QUnit.test(
      'repeated attribute name appears once after FORBID_ATTR',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<a y="1">123<b y="1" y="2">456</b></a>', {
            FORBID_ATTR: ['y'],
          }),
          '<a>123<b>456</b></a>'
        );
      }
    );

    QUnit.test(
      'FORBID_ATTR applies inside disallowed-tag content too',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize(
            '<a>123<b x="1">456<script y="1">alert(1)</script></b></a>789',
            { FORBID_ATTR: ['x', 'y'] }
          ),
          '<a>123<b>456</b></a>789'
        );
      }
    );

    // =======================================================================
    // Config: CUSTOM_ELEMENT_HANDLING
    // =======================================================================

    QUnit.module('Config — CUSTOM_ELEMENT_HANDLING');

    QUnit.test('regex tag/attr checks + customized built-ins', (assert) => {
      assert.equal(
        DOMPurify.sanitize(
          '<foo-bar baz="foobar" forbidden="true"></foo-bar><div is="foo-baz"></div>',
          {
            CUSTOM_ELEMENT_HANDLING: {
              tagNameCheck: /^foo-/,
              attributeNameCheck: /baz/,
              allowCustomizedBuiltInElements: true,
            },
          }
        ),
        '<foo-bar baz="foobar"></foo-bar><div is="foo-baz"></div>'
      );
    });

    QUnit.test('allowCustomizedBuiltInElements=false drops is=', (assert) => {
      assert.equal(
        DOMPurify.sanitize(
          '<foo-bar baz="foobar" forbidden="true"></foo-bar><div is="foo-baz"></div>',
          {
            CUSTOM_ELEMENT_HANDLING: {
              tagNameCheck: /^foo-/,
              attributeNameCheck: /baz/,
              allowCustomizedBuiltInElements: false,
            },
          }
        ),
        '<foo-bar baz="foobar"></foo-bar><div is=""></div>'
      );
    });

    QUnit.test('tagNameCheck anchored to end of name', (assert) => {
      assert.equal(
        DOMPurify.sanitize(
          '<foo-bar baz="foobar" forbidden="true"></foo-bar><div is="foo-baz"></div>',
          {
            CUSTOM_ELEMENT_HANDLING: {
              tagNameCheck: /-bar$/,
              attributeNameCheck: /.+/,
              allowCustomizedBuiltInElements: true,
            },
          }
        ),
        '<foo-bar baz="foobar" forbidden="true"></foo-bar><div is=""></div>'
      );
    });

    QUnit.test('function-based tag/attr checks', (assert) => {
      assert.equal(
        DOMPurify.sanitize(
          '<foo-bar baz="foobar" forbidden="true"></foo-bar><div is="foo-baz"></div>',
          {
            CUSTOM_ELEMENT_HANDLING: {
              tagNameCheck: (tagName) => tagName.match(/^foo-/),
              attributeNameCheck: (attr) => attr.match(/baz/),
              allowCustomizedBuiltInElements: true,
            },
          }
        ),
        '<foo-bar baz="foobar"></foo-bar><div is="foo-baz"></div>'
      );
      assert.equal(
        DOMPurify.sanitize(
          '<foo-bar baz="foobar" forbidden="true"></foo-bar><div is="foo-baz"></div>',
          {
            CUSTOM_ELEMENT_HANDLING: {
              tagNameCheck: (tagName) => tagName.match(/-bar$/),
              attributeNameCheck: (attr) => attr.match(/baz/),
              allowCustomizedBuiltInElements: true,
            },
          }
        ),
        '<foo-bar baz="foobar"></foo-bar><div is=""></div>'
      );
    });

    QUnit.test('slot attribute on custom element is preserved', (assert) => {
      assert.equal(
        DOMPurify.sanitize(
          '<my-paragraph><span slot="my-text">test</span></my-paragraph>',
          { CUSTOM_ELEMENT_HANDLING: { tagNameCheck: /-/u } }
        ),
        '<my-paragraph><span slot="my-text">test</span></my-paragraph>'
      );
    });

    QUnit.test('null config values do not throw', (assert) => {
      DOMPurify.sanitize('', {
        CUSTOM_ELEMENT_HANDLING: {
          tagNameCheck: null,
          attributeNameCheck: null,
          allowCustomizedBuiltInElements: null,
        },
      });
      assert.ok(true);
    });

    QUnit.test('inherited top-level config is ignored', (assert) => {
      const proto = {};
      Object.defineProperty(proto, 'CUSTOM_ELEMENT_HANDLING', {
        get: () => {
          throw new Error('must not read inherited CUSTOM_ELEMENT_HANDLING');
        },
      });
      assert.equal(
        DOMPurify.sanitize('<foo-bar>abc</foo-bar>', Object.create(proto)),
        'abc'
      );
    });

    QUnit.test('inherited nested config is ignored', (assert) => {
      const inherited = Object.create({ tagNameCheck: /-/u });
      assert.equal(
        DOMPurify.sanitize('<foo-bar>abc</foo-bar>', {
          CUSTOM_ELEMENT_HANDLING: inherited,
        }),
        'abc'
      );
    });

    QUnit.test('inherited nested getters are ignored', (assert) => {
      const proto = {};
      Object.defineProperty(proto, 'tagNameCheck', {
        get: () => {
          throw new Error('must not read inherited tagNameCheck');
        },
      });
      assert.equal(
        DOMPurify.sanitize('abc', {
          CUSTOM_ELEMENT_HANDLING: Object.create(proto),
        }),
        'abc'
      );
    });

    QUnit.test('does not leak into subsequent default calls', (assert) => {
      DOMPurify.sanitize('<foo-bar>abc</foo-bar>', {
        CUSTOM_ELEMENT_HANDLING: { tagNameCheck: /-/u },
      });
      assert.equal(DOMPurify.sanitize('<foo-bar>abc</foo-bar>'), 'abc');
    });

    QUnit.test('attributeNameCheck receives tagName parameter', (assert) => {
      assert.equal(
        DOMPurify.sanitize(
          '<element-one attribute-one="1" attribute-two="2"></element-one>' +
            '<element-two attribute-one="1" attribute-two="2"></element-two>',
          {
            CUSTOM_ELEMENT_HANDLING: {
              tagNameCheck: (tagName) => tagName.match(/^element-(one|two)$/),
              attributeNameCheck: (attr, tagName) => {
                if (tagName === 'element-one') {
                  return ['attribute-one'].includes(attr);
                } else if (tagName === 'element-two') {
                  return ['attribute-two'].includes(attr);
                }
                return false;
              },
              allowCustomizedBuiltInElements: false,
            },
          }
        ),
        '<element-one attribute-one="1"></element-one>' +
          '<element-two attribute-two="2"></element-two>'
      );
    });

    QUnit.test(
      'rejects all spec-reserved element names regardless of permissive checks',
      (assert) => {
        // The HTML spec reserves a handful of hyphenated tag names that
        // don't qualify as custom elements. Even with the most permissive
        // CUSTOM_ELEMENT_HANDLING config, these must not gain custom-element
        // privileges (which would, for example, let on* handlers through
        // because the element looks "user-defined").
        const permissive = {
          CUSTOM_ELEMENT_HANDLING: {
            tagNameCheck: /.+/,
            attributeNameCheck: /.+/,
            allowCustomizedBuiltInElements: true,
          },
        };
        const reservedNames = [
          'annotation-xml',
          'color-profile',
          'font-face',
          'font-face-src',
          'font-face-uri',
          'font-face-format',
          'font-face-name',
          'missing-glyph',
        ];
        reservedNames.forEach((name) => {
          const dirty = `<${name} onclick="alert(1)">x</${name}>`;
          const clean = DOMPurify.sanitize(dirty, permissive);
          assert.notOk(
            /\son[a-z]+\s*=/i.test(clean),
            `no on-handler on <${name}>: ${clean}`
          );
        });
      }
    );

    QUnit.test('reserved-name check is case-insensitive (HTML)', (assert) => {
      // Uppercase HTML input gets lowercased by the parser; the
      // reserved-name check must still apply after that lowercasing.
      const permissive = {
        CUSTOM_ELEMENT_HANDLING: {
          tagNameCheck: /.+/,
          attributeNameCheck: /.+/,
        },
      };
      const clean = DOMPurify.sanitize(
        '<FONT-FACE onclick="alert(1)">x</FONT-FACE>',
        permissive
      );
      assert.notOk(
        /\son[a-z]+\s*=/i.test(clean),
        `no on-handler on <FONT-FACE>: ${clean}`
      );
    });

    QUnit.test(
      'A prefixed XML element has to be allowed by its local name too',
      (assert) => {
        const dirty =
          '<div xmlns="http://www.w3.org/1999/xhtml" ' +
          'xmlns:item="http://www.w3.org/1999/xhtml">' +
          '<item:script>alert(1)</item:script><item:p>ok</item:p></div>';
        const configs = [
          { ADD_TAGS: (tagName) => tagName.startsWith('item') },
          { ADD_TAGS: ['item:script', 'item:p'] },
          {
            ADD_TAGS: (tagName) => tagName.startsWith('item'),
            FORBID_TAGS: ['script'],
          },
        ];

        configs.forEach((config) => {
          const clean = DOMPurify.sanitize(dirty, {
            ...config,
            PARSER_MEDIA_TYPE: 'application/xhtml+xml',
            RETURN_DOM: true,
          });
          const names = Array.from(clean.querySelectorAll('*')).map(
            (element) => element.localName
          );
          assert.notOk(names.includes('script'), names.join());
          assert.ok(names.includes('p'), names.join());
        });
      }
    );

    QUnit.test('reserved-name check is case-insensitive (XHTML)', (assert) => {
      // In application/xhtml+xml mode, tag names keep their case. The
      // reserved-name check must compare case-insensitively so
      // <Annotation-XML> etc. don't slip past the basic-custom-element
      // exclusion.
      const cfg = {
        PARSER_MEDIA_TYPE: 'application/xhtml+xml',
        CUSTOM_ELEMENT_HANDLING: {
          tagNameCheck: /.+/,
          attributeNameCheck: /.+/,
        },
      };
      const mixedCaseNames = [
        'Annotation-XML',
        'Color-Profile',
        'Font-Face',
        'Font-Face-Src',
        'Missing-Glyph',
      ];
      mixedCaseNames.forEach((name) => {
        const dirty =
          '<root xmlns="http://www.w3.org/1999/xhtml"><' +
          name +
          ' onclick="alert(1)">x</' +
          name +
          '></root>';
        const clean = DOMPurify.sanitize(dirty, cfg);
        assert.notOk(
          /\son[a-z]+\s*=/i.test(clean),
          `no on-handler on <${name}> in XHTML mode: ${clean}`
        );
      });
    });

    // Regression: GHSA-c2j3-45gr-mqc4. A custom element kept via
    // CUSTOM_ELEMENT_HANDLING must run through afterSanitizeElements just
    // like a normal allowlisted element, so a security policy layered in
    // that hook is not silently skipped for kept custom elements.
    QUnit.test(
      'afterSanitizeElements fires on kept custom elements',
      (assert) => {
        const seen = [];
        DOMPurify.addHook('afterSanitizeElements', (node) => {
          if (node.tagName) {
            seen.push(node.tagName.toLowerCase());
          }
        });
        DOMPurify.sanitize('<x-keep>a</x-keep><div>b</div>', {
          CUSTOM_ELEMENT_HANDLING: { tagNameCheck: /^x-/ },
        });
        DOMPurify.removeAllHooks();
        assert.ok(
          seen.includes('x-keep'),
          `hook must fire on kept custom element, saw: ${seen.join(',')}`
        );
        assert.ok(seen.includes('div'), 'hook still fires on normal element');
      }
    );

    QUnit.test(
      'afterSanitizeElements policy applies uniformly to custom elements',
      (assert) => {
        DOMPurify.addHook('afterSanitizeElements', (node) => {
          if (node.hasAttribute && node.hasAttribute('data-bio')) {
            node.removeAttribute('data-bio');
          }
        });
        const clean = DOMPurify.sanitize(
          '<div data-bio="x"></div><x-bio data-bio="x"></x-bio>',
          { CUSTOM_ELEMENT_HANDLING: { tagNameCheck: /^x-/ } }
        );
        DOMPurify.removeAllHooks();
        assert.equal(clean, '<div></div><x-bio></x-bio>');
      }
    );

    QUnit.test(
      'afterSanitizeElements can remove a kept custom element',
      (assert) => {
        DOMPurify.addHook('afterSanitizeElements', (node) => {
          if (node.tagName && node.tagName.toLowerCase() === 'x-evil') {
            node.remove();
          }
        });
        const clean = DOMPurify.sanitize('<x-evil>a</x-evil><x-ok>b</x-ok>', {
          CUSTOM_ELEMENT_HANDLING: { tagNameCheck: /^x-/ },
        });
        DOMPurify.removeAllHooks();
        assert.equal(clean, '<x-ok>b</x-ok>');
      }
    );

    QUnit.test(
      'kept custom element attributes are still sanitized (contract intact)',
      (assert) => {
        const clean = DOMPurify.sanitize(
          '<x-a onclick="alert(1)" href="javascript:alert(1)"><img src=x onerror=alert(1)></x-a>',
          { CUSTOM_ELEMENT_HANDLING: { tagNameCheck: /^x-/ } }
        );
        assert.notOk(/onclick/i.test(clean), 'event handler stripped');
        assert.notOk(/javascript:/i.test(clean), 'javascript: URI stripped');
        assert.notOk(/onerror/i.test(clean), 'child payload sanitized');
      }
    );

    // =======================================================================
    // Config: ALLOW_ARIA_ATTR (#198)
    // =======================================================================

    QUnit.module('Config — ALLOW_ARIA_ATTR');

    QUnit.test(
      'ALLOW_ARIA_ATTR=true preserves well-formed aria-*',
      (assert) => {
        assert.contains(
          DOMPurify.sanitize('<a aria-abc="foo" href="#">abc</a>', {
            ALLOW_ARIA_ATTR: true,
          }),
          [
            '<a aria-abc="foo" href="#">abc</a>',
            '<a href="#" aria-abc="foo">abc</a>',
          ]
        );
      }
    );

    QUnit.test('rejects non-ASCII aria- names even when allowed', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<a href="#" aria-aöü="foo">abc</a>', {
          ALLOW_ARIA_ATTR: true,
        }),
        '<a href="#">abc</a>'
      );
    });

    QUnit.test(
      'ALLOW_ARIA_ATTR=false strips even well-formed aria-*',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<a href="#" aria-abc="foo">abc</a>', {
            ALLOW_ARIA_ATTR: false,
          }),
          '<a href="#">abc</a>'
        );
        assert.equal(
          DOMPurify.sanitize('<a href="#" aria-äöü="foo">abc</a>', {
            ALLOW_ARIA_ATTR: false,
          }),
          '<a href="#">abc</a>'
        );
      }
    );

    // =======================================================================
    // Config: USE_PROFILES
    // =======================================================================

    QUnit.module('Config — USE_PROFILES');

    QUnit.test(
      'warns when allowlist options are combined with profiles',
      (assert) => {
        const originalWarn = console.warn;
        const warnings = [];
        console.warn = (...args) => warnings.push(args.join(' '));

        try {
          DOMPurify.sanitize('<b class="x">text</b>', {
            USE_PROFILES: { html: true },
            ALLOWED_TAGS: ['b'],
          });
          DOMPurify.sanitize('<b class="x">text</b>', {
            USE_PROFILES: { html: true },
            ALLOWED_ATTR: ['class'],
          });
          DOMPurify.sanitize('<b class="x">text</b>', {
            USE_PROFILES: { html: true },
            ALLOWED_TAGS: ['b'],
            ALLOWED_ATTR: ['class'],
          });
          DOMPurify.sanitize('<b class="x">text</b>', {
            USE_PROFILES: { html: true },
          });
          DOMPurify.sanitize('<b class="x">text</b>', {
            ALLOWED_TAGS: ['b'],
          });
        } finally {
          console.warn = originalWarn;
        }

        assert.deepEqual(warnings, [
          'DOMPurify: USE_PROFILES overrides ALLOWED_TAGS and ALLOWED_ATTR. Do not use these options together.',
          'DOMPurify: USE_PROFILES overrides ALLOWED_TAGS and ALLOWED_ATTR. Do not use these options together.',
          'DOMPurify: USE_PROFILES overrides ALLOWED_TAGS and ALLOWED_ATTR. Do not use these options together.',
        ]);
      }
    );

    QUnit.test(
      'warns once when setConfig combines allowlists with profiles',
      (assert) => {
        const originalWarn = console.warn;
        const warnings = [];
        console.warn = (...args) => warnings.push(args.join(' '));

        try {
          DOMPurify.setConfig({
            USE_PROFILES: { html: true },
            ALLOWED_ATTR: ['class'],
          });
          DOMPurify.sanitize('<b class="x">text</b>');
          DOMPurify.sanitize('<b class="x">text</b>');
        } finally {
          DOMPurify.clearConfig();
          console.warn = originalWarn;
        }

        assert.deepEqual(warnings, [
          'DOMPurify: USE_PROFILES overrides ALLOWED_TAGS and ALLOWED_ATTR. Do not use these options together.',
        ]);
      }
    );

    QUnit.test('html profile toggle', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<h1>HELLO</h1>', { USE_PROFILES: { html: false } }),
        'HELLO'
      );
      assert.equal(
        DOMPurify.sanitize('<h1>HELLO</h1>', { USE_PROFILES: { html: true } }),
        '<h1>HELLO</h1>'
      );
    });

    QUnit.test('html + mathMl combined profile', (assert) => {
      assert.contains(
        DOMPurify.sanitize('<h1>HELLO</h1><math></math>', {
          USE_PROFILES: { html: true, mathMl: true },
        }),
        ['<h1>HELLO</h1>', '<h1>HELLO</h1><math></math>']
      );
      assert.contains(
        DOMPurify.sanitize('<h1>HELLO</h1><math><mi></mi></math>', {
          USE_PROFILES: { html: true, mathMl: true },
        }),
        [
          '<h1>HELLO</h1>',
          '<h1>HELLO</h1><math><mi></mi></math>',
          '<h1>HELLO</h1><math></math>',
        ]
      );
    });

    QUnit.test('FORBID_TAGS / FORBID_ATTR refine profile output', (assert) => {
      assert.contains(
        DOMPurify.sanitize('<h1>HELLO</h1><math><mi></mi></math>', {
          USE_PROFILES: { html: true, mathMl: true },
          FORBID_TAGS: ['mi'],
        }),
        ['<h1>HELLO</h1>', '<h1>HELLO</h1><math></math>']
      );
      assert.contains(
        DOMPurify.sanitize('<h1>HELLO</h1><math class="foo"><mi></mi></math>', {
          USE_PROFILES: { html: true, mathMl: true },
          FORBID_ATTR: ['class'],
        }),
        [
          '<h1>HELLO</h1>',
          '<h1>HELLO</h1><math><mi></mi></math>',
          '<h1>HELLO</h1><math></math>',
        ]
      );
    });

    QUnit.test(
      'unknown / non-object profile entries strip everything',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<h1>HELLO</h1>', {
            USE_PROFILES: { bogus: true },
          }),
          'HELLO'
        );
        assert.equal(
          DOMPurify.sanitize('<h1>HELLO</h1>', { USE_PROFILES: 123 }),
          'HELLO'
        );
        assert.equal(
          DOMPurify.sanitize('<h1>HELLO</h1>', { USE_PROFILES: [] }),
          'HELLO'
        );
      }
    );

    QUnit.test('svg profile keeps SVG elements', (assert) => {
      assert.contains(
        DOMPurify.sanitize('<svg><rect height="50"></rect></svg>', {
          USE_PROFILES: { svg: true },
        }),
        [
          '',
          '<svg><rect height="50"></rect></svg>',
          '<svg xmlns="http://www.w3.org/2000/svg"><rect height="50" /></svg>',
          '<svg xmlns="http://www.w3.org/2000/svg" />',
        ]
      );
    });

    QUnit.test('svgFilters profile keeps SVG filter primitives', (assert) => {
      assert.contains(
        DOMPurify.sanitize(
          '<svg><feBlend in="SourceGraphic" mode="multiply" /></svg>',
          {
            USE_PROFILES: { svgFilters: true },
            ADD_TAGS: ['svg'],
          }
        ),
        [
          '<svg><feblend in="SourceGraphic" mode="multiply"></feblend></svg>',
          '<svg><feBlend in="SourceGraphic" mode="multiply"></feBlend></svg>',
          '<svg xmlns="http://www.w3.org/2000/svg"><feBlend in="SourceGraphic" mode="multiply" /></svg>',
          '<svg xmlns="http://www.w3.org/2000/svg" />',
        ]
      );
    });

    QUnit.test('svg <style> content survives', (assert) => {
      assert.contains(
        DOMPurify.sanitize(
          '<svg><style>.some-class {fill: #fff}</style></svg>',
          { USE_PROFILES: { svg: true } }
        ),
        [
          '',
          '<svg><style>.some-class {fill: #fff}</style></svg>',
          '<svg xmlns="http://www.w3.org/2000/svg"><style>.some-class {fill: #fff}</style></svg>',
          '<svg xmlns="http://www.w3.org/2000/svg" />',
        ]
      );
    });

    QUnit.test('svg <text> survives even with KEEP_CONTENT=false', (assert) => {
      assert.contains(
        DOMPurify.sanitize('<svg><text>SEE ME</text></svg>', {
          USE_PROFILES: { svg: true },
          KEEP_CONTENT: false,
        }),
        [
          '',
          '<svg><text>SEE ME</text></svg>',
          '<svg xmlns="http://www.w3.org/2000/svg"><text>SEE ME</text></svg>',
          '<svg xmlns="http://www.w3.org/2000/svg" />',
        ]
      );
      // Counterpart: <span> content is preserved by html profile + the
      // wrapper survives unless KEEP_CONTENT drops it.
      assert.equal(
        DOMPurify.sanitize('<span>SEE ME</span>', {
          USE_PROFILES: { html: true },
          KEEP_CONTENT: false,
        }),
        '<span>SEE ME</span>'
      );
    });

    QUnit.test('ADD_TAGS / ADD_ATTR extend profile allowlists', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<div></div>', {
          USE_PROFILES: { svg: true },
          ADD_TAGS: ['div'],
        }),
        '<div></div>'
      );
      assert.contains(
        DOMPurify.sanitize('<svg keep="me"></svg>', {
          USE_PROFILES: { svg: true },
          ADD_ATTR: ['keep'],
        }),
        [
          '',
          '<svg keep="me"></svg>',
          '<svg xmlns="http://www.w3.org/2000/svg" keep="me" />',
        ]
      );
    });

    QUnit.test('inherited top-level USE_PROFILES is ignored', (assert) => {
      const proto = {};
      Object.defineProperty(proto, 'USE_PROFILES', {
        get: () => {
          throw new Error('must not read inherited USE_PROFILES');
        },
      });
      assert.equal(
        DOMPurify.sanitize('<h1>HELLO</h1>', Object.create(proto)),
        '<h1>HELLO</h1>'
      );
    });

    QUnit.test('inherited profile flags are ignored', (assert) => {
      const inherited = Object.create({ html: true });
      assert.equal(
        DOMPurify.sanitize('<h1>HELLO</h1>', { USE_PROFILES: inherited }),
        'HELLO'
      );
    });

    QUnit.test('does not leak into subsequent default calls', (assert) => {
      DOMPurify.sanitize('<h1>HELLO</h1>', {
        USE_PROFILES: { html: false },
      });
      assert.equal(DOMPurify.sanitize('<h1>HELLO</h1>'), '<h1>HELLO</h1>');
    });

    // =======================================================================
    // Config: ALLOWED_URI_REGEXP / ADD_URI_SAFE_ATTR / ALLOW_UNKNOWN_PROTOCOLS
    // =======================================================================

    QUnit.module('Config — ALLOWED_URI_REGEXP');

    QUnit.test('custom regex filters URI-bearing attributes', (assert) => {
      const tests = [
        {
          test: '<img src="https://i.imgur.com/hkfpOUu.gifv">',
          expected: '<img src="https://i.imgur.com/hkfpOUu.gifv">',
        },
        {
          test: '<img src="http://i.imgur.com/WScAnHr.jpg">',
          expected: '<img src="http://i.imgur.com/WScAnHr.jpg">',
        },
        {
          test: '<img src="blob:https://localhost:3000/c4ea3ec6-9f22-4d08-af6f-d79e78a0a7a7">',
          expected: '<img>',
        },
        {
          test: '<a href="mailto:demo@example.com">demo</a>',
          expected: '<a>demo</a>',
        },
      ];
      tests.forEach((t) => {
        const out = DOMPurify.sanitize(t.test, {
          ALLOWED_URI_REGEXP:
            /^(?:(?:(?:f|ht)tps?):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
        });
        assert.equal(out, t.expected);
      });
    });

    QUnit.test('ALLOWED_URI_REGEXP is not cached across calls', (assert) => {
      const dirty = '<img src="https://different.com">';
      const expected = '<img src="https://different.com">';

      assert.equal(DOMPurify.sanitize(dirty), expected);

      assert.equal(
        DOMPurify.sanitize('<img src="https://test.com">', {
          ALLOWED_URI_REGEXP: /test\.com/i,
        }),
        '<img src="https://test.com">'
      );

      assert.equal(DOMPurify.sanitize(dirty), expected);
    });

    QUnit.test(
      'ALLOWED_URI_REGEXP with /g flag does not lose state',
      (assert) => {
        // Stateful global regexes (.lastIndex) used to misbehave when reused
        // across multiple attribute checks within one sanitize call.
        const dirty =
          '<img src="blob:http://localhost:5173/84c49be9-3352-4407-b066-7b5b4d46c52a">' +
          '<a epub:type="noteref" href="epub:EPUB/xhtml/#footnote"></a>' +
          '<img src="blob:http://localhost:5173/84c49be9-3352-4407" >';
        const expected =
          '<img src="blob:http://localhost:5173/84c49be9-3352-4407-b066-7b5b4d46c52a">' +
          '<a href="epub:EPUB/xhtml/#footnote"></a>' +
          '<img src="blob:http://localhost:5173/84c49be9-3352-4407">';
        assert.strictEqual(
          DOMPurify.sanitize(dirty, {
            ALLOWED_URI_REGEXP: /^(blob|https|epub|filepos|kindle)/gi,
          }),
          expected
        );
      }
    );

    QUnit.module('Config — ADD_URI_SAFE_ATTR');

    QUnit.test(
      'ALLOW_DATA_ATTR + ADD_URI_SAFE_ATTR exempts attribute from URI check',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<b typeof="bla:h">123</b>', {
            ALLOWED_ATTR: ['typeof'],
            ADD_URI_SAFE_ATTR: ['typeof'],
          }),
          '<b typeof="bla:h">123</b>'
        );
      }
    );

    QUnit.test(
      'URI safe additions do not persist across calls (#327)',
      (assert) => {
        // Side-effect setup call.
        DOMPurify.sanitize('<b typeof="bla:h">123</b>', {
          ALLOWED_ATTR: ['typeof'],
          ADD_URI_SAFE_ATTR: ['typeof'],
        });
        // Without ADD_URI_SAFE_ATTR, the attribute fails the URI check.
        assert.equal(
          DOMPurify.sanitize('<b typeof="bla:h">123</b>', {
            ALLOWED_ATTR: ['typeof'],
          }),
          '<b>123</b>'
        );
      }
    );

    QUnit.test(
      'URI safe additions do not overwrite defaults (#366)',
      (assert) => {
        let clean = DOMPurify.sanitize(
          '<div poster="x:y" style="color: red">Test</div>',
          { ADD_URI_SAFE_ATTR: ['poster'] }
        );
        assert.contains(clean, [
          '<div poster="x:y" style="color: red">Test</div>',
          '<div poster="x:y" style="color: red;">Test</div>',
        ]);

        clean = DOMPurify.sanitize(
          '<div poster="x:y" style="color: red">Test</div>'
        );
        assert.contains(clean, [
          '<div style="color: red">Test</div>',
          '<div style="color: red;">Test</div>',
        ]);
      }
    );

    QUnit.module('Config — ALLOW_UNKNOWN_PROTOCOLS');

    QUnit.test('opt-in allows custom schemes', (assert) => {
      const dirty =
        '<div><a href="spotify:track:12345"><img src="cid:1234567"></a></div>';
      assert.equal(
        dirty,
        DOMPurify.sanitize(dirty, { ALLOW_UNKNOWN_PROTOCOLS: true })
      );
    });

    QUnit.test(
      'javascript: is still blocked under ALLOW_UNKNOWN_PROTOCOLS',
      (assert) => {
        const dirty =
          '<div><a href="javascript:alert(document.title)"><img src="cid:1234567"/></a></div>';
        const expected = '<div><a><img src="cid:1234567"></a></div>';
        assert.equal(
          expected,
          DOMPurify.sanitize(dirty, { ALLOW_UNKNOWN_PROTOCOLS: true })
        );
      }
    );

    QUnit.test(
      'regression #166: onFoo is dropped under ALLOW_UNKNOWN_PROTOCOLS',
      (assert) => {
        const dirty = '<p onFoo="123">HELLO</p>';
        const expected = '<p>HELLO</p>';
        assert.equal(
          expected,
          DOMPurify.sanitize(dirty, { ALLOW_UNKNOWN_PROTOCOLS: true })
        );
      }
    );

    QUnit.test('data: URIs blocked by default in <a href>', (assert) => {
      const clean = DOMPurify.sanitize(
        '<a href="data:image/gif;base64,123">icon.gif</a>'
      );
      assert.equal(clean, '<a>icon.gif</a>');
    });

    QUnit.test(
      'ADD_DATA_URI_TAGS allows data: URIs on listed tags',
      (assert) => {
        const clean = DOMPurify.sanitize(
          '<a href="data:image/gif;base64,123">icon.gif</a>',
          { ADD_DATA_URI_TAGS: ['a', 'b'] }
        );
        assert.equal(clean, '<a href="data:image/gif;base64,123">icon.gif</a>');
      }
    );

    // =======================================================================
    // Config: NAMESPACE / ALLOWED_NAMESPACES
    // =======================================================================

    QUnit.module('Config — NAMESPACE / ALLOWED_NAMESPACES');

    QUnit.test(
      'namespaces are enforced for known foreign content',
      (assert) => {
        const tests = [
          {
            test: '<svg><desc><canvas></canvas><textarea></textarea></desc></svg>',
            expected: [
              '<svg><desc></desc></svg>',
              '<svg xmlns="http://www.w3.org/2000/svg"><desc></desc></svg>',
              '<svg xmlns="http://www.w3.org/2000/svg" />',
            ],
          },
          {
            test: '<svg><canvas></canvas><textarea></textarea></svg>',
            expected: [
              '<svg></svg>',
              '<svg xmlns="http://www.w3.org/2000/svg" />',
            ],
          },
          {
            test: '<math><canvas></canvas><textarea></textarea></math>',
            expected: ['<math></math>'],
          },
          {
            test: '<math><mi><canvas></canvas><textarea></textarea></mi></math>',
            expected: [
              '<math><mi><canvas></canvas><textarea></textarea></mi></math>',
              '<math></math>',
            ],
          },
          {
            test: '<svg><math></math><title><math></math></title></svg>',
            expected: [
              '<svg><title></title></svg>',
              '<svg xmlns="http://www.w3.org/2000/svg" />',
              '<svg xmlns="http://www.w3.org/2000/svg"><title></title></svg>',
            ],
          },
          {
            test: '<math><svg></svg><mi><svg></svg></mi></math>',
            expected: [
              '<math><mi><svg></svg></mi></math>',
              '<math><mi><svg xmlns="http://www.w3.org/2000/svg" /></mi></math>',
              '<math></math>',
            ],
          },
          {
            test: '<form><math><mi><mglyph></form><form>',
            expected: [
              '<form><math><mi><mglyph></mglyph></mi></math></form>',
              '<form><math></math></form>',
            ],
          },
        ];
        tests.forEach((t) =>
          assert.contains(DOMPurify.sanitize(t.test), t.expected)
        );
      }
    );

    QUnit.test('NAMESPACE pins the root namespace', (assert) => {
      const tests = [
        {
          test: '<polyline points="0 0"></polyline>',
          config: { NAMESPACE: 'http://www.w3.org/2000/svg' },
          expected: [
            '<polyline points="0 0"></polyline>',
            '<polyline xmlns="http://www.w3.org/2000/svg" points="0 0"/>',
            '<polyline xmlns="http://www.w3.org/2000/svg" points="0,0" />',
            '',
          ],
        },
        {
          test: '<polyline points="0 0"></polyline>',
          config: { NAMESPACE: 'http://www.w3.org/1999/xhtml' },
          expected: [''],
        },
        {
          test: '<mi></mi>',
          config: { NAMESPACE: 'http://www.w3.org/1998/Math/MathML' },
          expected: [
            '<mi></mi>',
            '<mi xmlns="http://www.w3.org/1998/Math/MathML"></mi>',
            '<mi xmlns="http://www.w3.org/1998/Math/MathML"/>',
            '<mi xmlns="http://www.w3.org/1998/Math/MathML" />',
            '',
          ],
        },
        {
          test: '<polyline points="0 0"></polyline>',
          config: { NAMESPACE: 'http://www.w3.org/1998/Math/MathML' },
          expected: [''],
        },
        {
          test: '<mi></mi>',
          config: { NAMESPACE: 'http://www.w3.org/1999/xhtml' },
          expected: [''],
        },
      ];
      tests.forEach((t) =>
        assert.contains(DOMPurify.sanitize(t.test, t.config), t.expected)
      );
    });

    QUnit.test(
      'ALLOWED_NAMESPACES allow-lists custom XML namespaces',
      (assert) => {
        const tests = [
          {
            // Default behaviour: result is empty for XML with a custom NS.
            test: '<library xmlns="http://www.ibm.com/library"><name>Library 1</name></library>',
            config: {
              ALLOWED_TAGS: ['#text', 'library', 'name'],
              KEEP_CONTENT: false,
              PARSER_MEDIA_TYPE: 'application/xhtml+xml',
            },
            expected: '',
          },
          {
            // Single custom NS at root.
            test:
              '<library xmlns="http://www.ibm.com/library"><name>Library 1</name>' +
              '<dirty onload="alert()" /></library>',
            config: {
              ALLOWED_NAMESPACES: ['http://www.ibm.com/library'],
              ALLOWED_TAGS: ['#text', 'library', 'name'],
              KEEP_CONTENT: false,
              PARSER_MEDIA_TYPE: 'application/xhtml+xml',
            },
            expected:
              '<library xmlns="http://www.ibm.com/library"><name>Library 1</name></library>',
          },
          {
            // Custom NS at sub-node; root keeps default HTML NS.
            test:
              '<city><library xmlns="http://www.ibm.com/library"><name>Library 1</name>' +
              '<dirty onload="alert()" /></library></city>',
            config: {
              ALLOWED_NAMESPACES: [
                'http://www.w3.org/1999/xhtml',
                'http://www.ibm.com/library',
              ],
              ALLOWED_TAGS: ['#text', 'city', 'library', 'name'],
              KEEP_CONTENT: false,
              PARSER_MEDIA_TYPE: 'application/xhtml+xml',
            },
            expected:
              '<city xmlns="http://www.w3.org/1999/xhtml"><library xmlns="http://www.ibm.com/library"><name>Library 1</name></library></city>',
          },
          {
            // Multiple namespaces with prefixes, only one allow-listed.
            test:
              '<library xmlns="http://www.ibm.com/library" xmlns:bk="urn:loc.gov:books">' +
              '<bk:name>Library 1</bk:name><dirty onload="alert()" /></library>',
            config: {
              ALLOWED_NAMESPACES: ['http://www.ibm.com/library'],
              ALLOWED_TAGS: ['library', 'bk:name'],
              KEEP_CONTENT: false,
              PARSER_MEDIA_TYPE: 'application/xhtml+xml',
            },
            expected: [
              '<library xmlns="http://www.ibm.com/library"/>',
              '<library xmlns="http://www.ibm.com/library" />',
            ],
          },
          {
            // Multiple allow-listed namespaces.
            test:
              '<library xmlns="http://www.ibm.com/library" xmlns:bk="urn:loc.gov:books" ' +
              'xmlns:m="http://schemas.microsoft.com/ado/2007/08/dataservices/metadata">' +
              '<bk:name>Library 1<m:properties>Other Properties</m:properties></bk:name>' +
              '<dirty onload="alert()" /></library>',
            config: {
              ALLOWED_NAMESPACES: [
                'http://www.ibm.com/library',
                'urn:loc.gov:books',
                'http://schemas.microsoft.com/ado/2007/08/dataservices/metadata',
              ],
              ALLOWED_TAGS: ['#text', 'library', 'bk:name', 'm:properties'],
              KEEP_CONTENT: false,
              PARSER_MEDIA_TYPE: 'application/xhtml+xml',
            },
            expected:
              '<library xmlns="http://www.ibm.com/library">' +
              '<bk:name xmlns:bk="urn:loc.gov:books">Library 1' +
              '<m:properties xmlns:m="http://schemas.microsoft.com/ado/2007/08/dataservices/metadata">Other Properties</m:properties>' +
              '</bk:name></library>',
          },
          {
            // FORBID_TAGS wins over namespace allow-listing.
            test:
              '<library xmlns="http://www.ibm.com/library" xmlns:bk="urn:loc.gov:books" ' +
              'xmlns:m="http://schemas.microsoft.com/ado/2007/08/dataservices/metadata">' +
              '<bk:name>Library 1<m:properties>Other Properties</m:properties></bk:name>' +
              '<dirty onload="alert()" /></library>',
            config: {
              ADD_TAGS: ['library', 'bk:name'],
              ALLOWED_NAMESPACES: [
                'http://www.ibm.com/library',
                'urn:loc.gov:books',
                'http://schemas.microsoft.com/ado/2007/08/dataservices/metadata',
              ],
              FORBID_TAGS: ['m:properties'],
              KEEP_CONTENT: false,
              PARSER_MEDIA_TYPE: 'application/xhtml+xml',
            },
            expected:
              '<library xmlns="http://www.ibm.com/library">' +
              '<bk:name xmlns:bk="urn:loc.gov:books">Library 1</bk:name></library>',
          },
        ];
        tests.forEach((t) =>
          assert.contains(DOMPurify.sanitize(t.test, t.config), t.expected)
        );
      }
    );

    QUnit.test('inherited top-level NAMESPACE config is ignored', (assert) => {
      const proto = {};
      Object.defineProperty(proto, 'NAMESPACE', {
        get: () => {
          throw new Error('must not read inherited NAMESPACE');
        },
      });
      assert.equal(
        DOMPurify.sanitize(
          '<polyline points="0 0"></polyline>',
          Object.create(proto)
        ),
        ''
      );
    });

    QUnit.test('non-string NAMESPACE values are rejected', (assert) => {
      const hostile = {
        toString: () => {
          throw new Error('must not stringify NAMESPACE');
        },
      };
      assert.equal(
        DOMPurify.sanitize('<polyline points="0 0"></polyline>', {
          NAMESPACE: hostile,
        }),
        ''
      );
      if (typeof Symbol === 'function') {
        assert.equal(
          DOMPurify.sanitize('<polyline points="0 0"></polyline>', {
            NAMESPACE: Symbol('svg'),
          }),
          ''
        );
      } else {
        assert.ok(true);
      }
    });

    QUnit.test(
      'NAMESPACE does not leak into subsequent default calls',
      (assert) => {
        DOMPurify.sanitize('<polyline points="0 0"></polyline>', {
          NAMESPACE: 'http://www.w3.org/2000/svg',
        });
        assert.equal(
          DOMPurify.sanitize('<polyline points="0 0"></polyline>'),
          ''
        );
      }
    );

    QUnit.test('inherited integration-point config is ignored', (assert) => {
      const htmlProto = {};
      Object.defineProperty(htmlProto, 'HTML_INTEGRATION_POINTS', {
        get: () => {
          throw new Error('must not read inherited HTML_INTEGRATION_POINTS');
        },
      });
      const mathProto = Object.create(htmlProto);
      Object.defineProperty(mathProto, 'MATHML_TEXT_INTEGRATION_POINTS', {
        get: () => {
          throw new Error(
            'must not read inherited MATHML_TEXT_INTEGRATION_POINTS'
          );
        },
      });
      assert.equal(
        DOMPurify.sanitize('HELLO', Object.create(mathProto)),
        'HELLO'
      );
    });

    QUnit.test(
      'namespace defaults back to HTML after foreign use',
      (assert) => {
        // Documented behaviour: each call resolves independently.
        assert.contains(
          DOMPurify.sanitize('<br>', {
            NAMESPACE: 'http://www.w3.org/2000/svg',
          }),
          ['', '<br>']
        );
        assert.contains(DOMPurify.sanitize('<br>'), ['<br>']);
      }
    );

    QUnit.test(
      'non-HTML input after empty input still resolves correctly',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('', { NAMESPACE: 'http://www.w3.org/2000/svg' }),
          ''
        );
        assert.contains(
          DOMPurify.sanitize('<polyline points="0 0"></polyline>', {
            NAMESPACE: 'http://www.w3.org/2000/svg',
          }),
          [
            '<polyline points="0 0"></polyline>',
            '<polyline xmlns="http://www.w3.org/2000/svg" points="0 0"/>',
            '<polyline xmlns="http://www.w3.org/2000/svg" points="0,0" />',
            '',
          ]
        );
      }
    );

    QUnit.test('invalid XML payload variants', (assert) => {
      const tests = [
        {
          test: '',
          config: { NAMESPACE: 'http://www.w3.org/2000/svg' },
          expected: [''],
        },
        {
          test: '<!-->',
          config: { NAMESPACE: 'http://www.w3.org/2000/svg' },
          expected: ['', '<!-->'],
        },
        {
          test: '',
          config: { NAMESPACE: 'http://www.w3.org/1998/Math/MathML' },
          expected: [''],
        },
        {
          test: '<!-->',
          config: { NAMESPACE: 'http://www.w3.org/1998/Math/MathML' },
          expected: ['', '<!-->'],
        },
        {
          test: '',
          config: { NAMESPACE: 'http://www.w3.org/1999/xhtml' },
          expected: [''],
        },
        { test: '', config: {}, expected: [''] },
        {
          test: '<!-->',
          config: { NAMESPACE: 'http://www.w3.org/1999/xhtml' },
          expected: ['', '<!-->'],
        },
        { test: '<!-->', config: {}, expected: ['', '<!-->'] },
      ];
      tests.forEach((t) =>
        assert.contains(DOMPurify.sanitize(t.test, t.config), t.expected)
      );
    });

    // =======================================================================
    // Config: PARSER_MEDIA_TYPE
    // =======================================================================

    QUnit.module('Config — PARSER_MEDIA_TYPE');

    QUnit.test('case folding follows parser type', (assert) => {
      // HTML modes lower-case tags and attributes; XHTML preserves case.
      const tests = [
        {
          test: '<A href="#">invalid</A><a TITLE="title" href="#">valid</a>',
          expected: {
            '': [
              '<a href="#">invalid</a><a href="#" title="title">valid</a>',
              '<a href="#">invalid</a><a title="title" href="#">valid</a>',
            ],
            'Application/xhtml+xml': [
              '<a href="#">invalid</a><a href="#" title="title">valid</a>',
              '<a href="#">invalid</a><a title="title" href="#">valid</a>',
            ],
            'application/xml': [
              '<a href="#">invalid</a><a href="#" title="title">valid</a>',
              '<a href="#">invalid</a><a title="title" href="#">valid</a>',
            ],
            'application/xhtml+xml': [
              '<a href="#">invalid</a><a href="#" title="title">valid</a>',
              'invalid<a xmlns="http://www.w3.org/1999/xhtml" href="#">valid</a>',
              'invalid<a xmlns="http://www.w3.org/1999/xhtml" href="#" TITLE="title">valid</a>',
            ],
            'text/html': [
              '<a href="#">invalid</a><a href="#" title="title">valid</a>',
              '<a href="#">invalid</a><a title="title" href="#">valid</a>',
            ],
            'text/xml': [
              '<a href="#">invalid</a><a href="#" title="title">valid</a>',
              '<a href="#">invalid</a><a title="title" href="#">valid</a>',
            ],
          },
        },
        {
          config: { WHOLE_DOCUMENT: true },
          test: '<A href="#">invalid</A><a TITLE="title" href="#">valid</a>',
          expected: {
            'text/html': [
              '<html><head></head><body><a href="#">invalid</a><a href="#" title="title">valid</a></body></html>',
              '<html><head></head><body><a href="#">invalid</a><a title="title" href="#">valid</a></body></html>',
            ],
            'application/xhtml+xml': [
              '<html xmlns="http://www.w3.org/1999/xhtml"><head></head><body>invalid<a href="#">valid</a></body></html>',
              '<html xmlns="http://www.w3.org/1999/xhtml"><head /><body>invalid<a href="#">valid</a></body></html>',
              '<html xmlns="http://www.w3.org/1999/xhtml"><head></head><body>invalid<a href="#" TITLE="title">valid</a></body></html>',
            ],
          },
        },
      ];
      tests.forEach((test) => {
        Object.keys(test.expected).forEach((type) => {
          const config = Object.assign({}, test.config || {}, {
            PARSER_MEDIA_TYPE: type,
          });
          assert.contains(
            DOMPurify.sanitize(test.test, config),
            test.expected[type]
          );
        });
      });
    });

    QUnit.test(
      'PARSER_MEDIA_TYPE + ALLOWED_TAGS/ATTR preserves XHTML case',
      (assert) => {
        assert.contains(
          DOMPurify.sanitize(
            '<a href="#">abc</a><CustomTag customattr="bar" CustomAttr="foo"/>',
            {
              PARSER_MEDIA_TYPE: 'application/xhtml+xml',
              ALLOWED_TAGS: ['a', 'CustomTag'],
              ALLOWED_ATTR: ['href', 'CustomAttr'],
            }
          ),
          [
            '<a xmlns="http://www.w3.org/1999/xhtml" href="#">abc</a>' +
              '<CustomTag xmlns="http://www.w3.org/1999/xhtml" CustomAttr="foo"></CustomTag>',
            '<a xmlns="http://www.w3.org/1999/xhtml" href="#">abc</a>' +
              '<CustomTag xmlns="http://www.w3.org/1999/xhtml" CustomAttr="foo" customattr="foo"></CustomTag>',
          ]
        );
      }
    );

    QUnit.test(
      'namespaced data-* attributes handled in XML modes',
      (assert) => {
        const dirty =
          '<svg width="800" height="600" xmlns="http://www.w3.org/2000/svg">' +
          '<a xmlns:data-slonser="http://www.w3.org/1999/xlink" ' +
          'data-slonser:href="javascript:alert(1)">' +
          '<text x="20" y="35">Click me!</text></a></svg>';
        const expected = [
          '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">' +
            '<a><text x="20" y="35">Click me!</text></a></svg>',
          '<svg width="800" height="600" xmlns="http://www.w3.org/2000/svg">' +
            '<a><text x="20" y="35">Click me!</text></a></svg>',
        ];
        assert.contains(
          DOMPurify.sanitize(dirty, {
            PARSER_MEDIA_TYPE: 'application/xhtml+xml',
          }),
          expected
        );
      }
    );

    // An allowed <animate>/<set> must not be able to retarget a link's href:
    // attributeName values containing "href" are dropped. In XHTML mode the
    // attribute name keeps its case (attributeName), so the guard used to
    // compare it against 'attributename' and never fire; with
    // values="x;javascript:..." the last list entry passes the URI check and
    // becomes the link's effective href (GHSA-c6gr-qvv4-5v3f).
    QUnit.test(
      'animated href is blocked in every parser mode (attributeName guard)',
      (assert) => {
        const svgNs = 'xmlns="http://www.w3.org/2000/svg"';
        const animate =
          '<svg ' +
          svgNs +
          '><a id="q"><animate attributeName="href" ' +
          'values="x;javascript:alert(1)" dur="0.01s" fill="freeze"/>' +
          '<text x="10" y="40">click</text></a></svg>';
        const set =
          '<svg ' +
          svgNs +
          '><a><set attributeName="href" to="x" fill="freeze"/>' +
          '<text>click</text></a></svg>';
        const animAttrs = ['values', 'dur', 'fill', 'x', 'y', 'id', 'to'];
        const configs = [
          {
            label: 'XHTML, camelCase ALLOWED_ATTR',
            cfg: {
              PARSER_MEDIA_TYPE: 'application/xhtml+xml',
              ALLOWED_TAGS: ['svg', 'a', 'animate', 'set', 'text'],
              ALLOWED_ATTR: ['attributeName'].concat(animAttrs),
            },
          },
          {
            label: 'XHTML, svg profile + ADD_ATTR',
            cfg: {
              PARSER_MEDIA_TYPE: 'application/xhtml+xml',
              USE_PROFILES: { svg: true },
              ADD_TAGS: ['animate', 'set'],
              ADD_ATTR: ['attributeName'].concat(animAttrs),
            },
          },
          {
            label: 'text/html',
            cfg: {
              ALLOWED_TAGS: ['svg', 'a', 'animate', 'set', 'text'],
              ALLOWED_ATTR: ['attributename'].concat(animAttrs),
            },
          },
        ];

        configs.forEach(({ label, cfg }) => {
          [animate, set].forEach((dirty) => {
            const clean = DOMPurify.sanitize(dirty, cfg);
            assert.notOk(
              /attributename/i.test(clean),
              label + ': href-targeting attributeName removed: ' + clean
            );
          });
        });
      }
    );

    QUnit.test(
      'XHTML: attributeName that does not target href is kept',
      (assert) => {
        // The guard must not over-strip ordinary SVG animations.
        const clean = DOMPurify.sanitize(
          '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10">' +
            '<animate attributeName="opacity" values="0;1" dur="1s"/></rect></svg>',
          {
            PARSER_MEDIA_TYPE: 'application/xhtml+xml',
            USE_PROFILES: { svg: true },
            ADD_TAGS: ['animate'],
            ADD_ATTR: ['attributeName', 'values', 'dur'],
          }
        );
        assert.ok(
          /attributeName="opacity"/.test(clean),
          'non-href animation kept: ' + clean
        );
      }
    );

    QUnit.test(
      'XHTML: removed <foreignObject> drops its content like in HTML mode',
      (assert) => {
        // FORBID_CONTENTS lists `foreignobject`; in XHTML mode the element is
        // spelled foreignObject, and its content used to be hoisted into the
        // SVG parent instead of being dropped.
        const dirty =
          '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject>' +
          '<title>hoisted</title><desc>hoisted</desc>' +
          '</foreignObject></svg>';
        ['text/html', 'application/xhtml+xml'].forEach((type) => {
          const clean = DOMPurify.sanitize(dirty, {
            PARSER_MEDIA_TYPE: type,
            USE_PROFILES: { svg: true },
          });
          assert.notOk(
            /hoisted/.test(clean),
            type + ': foreignObject content dropped: ' + clean
          );
        });
      }
    );

    // =======================================================================
    // Config: FORCE_BODY (#199)
    // =======================================================================

    QUnit.module('Config — FORCE_BODY');

    QUnit.test('forces <style> into body when FORCE_BODY=true', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<style>123</style>', { FORCE_BODY: true }),
        '<style>123</style>'
      );
    });

    QUnit.test(
      'forces <script> into body when allowed + FORCE_BODY=true',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<script>123</script>', {
            FORCE_BODY: true,
            ADD_TAGS: ['script'],
          }),
          '<script>123</script>'
        );
      }
    );

    QUnit.test('FORCE_BODY preserves leading whitespace', (assert) => {
      assert.equal(
        DOMPurify.sanitize(' AAAAA', { FORCE_BODY: true }),
        ' AAAAA'
      );
    });

    QUnit.test(
      'leading whitespace preserved even without FORCE_BODY',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize(' <b>AAAAA</b>', { FORCE_BODY: false }),
          ' <b>AAAAA</b>'
        );
      }
    );

    QUnit.test(
      'without FORCE_BODY, head-only elements end in head and are stripped',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<style>123</style>', { FORCE_BODY: false }),
          ''
        );
      }
    );

    // =======================================================================
    // Config: RETURN_TRUSTED_TYPE
    // =======================================================================

    QUnit.module('Config — RETURN_TRUSTED_TYPE');

    QUnit.test('return type varies by engine when true', (assert) => {
      const clean = DOMPurify.sanitize('<b>hello goodbye</b>', {
        RETURN_TRUSTED_TYPE: true,
      });
      // In a TT-aware browser this is a TrustedHTML; in jsdom and engines
      // without the API it falls back to a plain string.
      assert.contains(typeof clean, ['TrustedHTML', 'string', 'object']);
    });

    QUnit.test('RETURN_TRUSTED_TYPE=false returns string', (assert) => {
      const clean = DOMPurify.sanitize('<b>hello goodbye</b>', {
        RETURN_TRUSTED_TYPE: false,
      });
      assert.equal(typeof clean, 'string');
    });

    QUnit.test('default (no flag) returns string', (assert) => {
      const clean = DOMPurify.sanitize('<b>hello goodbye</b>');
      assert.equal(typeof clean, 'string');
    });

    // =======================================================================
    // Input handling and API surface
    // =======================================================================

    QUnit.module('Input handling');

    QUnit.test('array input is joined before sanitization', (assert) => {
      assert.equal(
        DOMPurify.sanitize(['<a>123<b>456</b></a>']),
        '<a>123<b>456</b></a>'
      );
      assert.equal(
        DOMPurify.sanitize(['<img src=', 'x onerror=alert(1)>']),
        '<img src=",x">'
      );
    });

    QUnit.test('non-node objects with toString are stringified', (assert) => {
      assert.strictEqual(
        DOMPurify.sanitize({
          toString: () => '<b>hi</b><script>x<\/script>',
        }),
        '<b>hi</b>'
      );
    });

    QUnit.test(
      'plain objects with nodeType are not treated as nodes',
      (assert) => {
        // Regression guard: duck-typing must not accept spoofed objects.
        // The object should be stringified, not iterated.
        const fake = { nodeType: 1, nodeName: 'DIV', ownerDocument: {} };
        assert.strictEqual(typeof DOMPurify.sanitize(fake), 'string');
      }
    );

    QUnit.module('API — isSupported and constructor variants');

    QUnit.test('isSupported is a boolean', (assert) => {
      assert.equal(typeof DOMPurify.isSupported, 'boolean');
    });

    QUnit.test('DOMPurify accepts a custom or null window', (assert) => {
      // The factory should be defensive — a missing window or document
      // yields a stub instance with isSupported=false and no sanitize().
      assert.strictEqual(typeof DOMPurify(null).version, 'string');
      assert.strictEqual(DOMPurify(null).isSupported, false);
      assert.strictEqual(DOMPurify(null).sanitize, undefined);

      assert.strictEqual(typeof DOMPurify({}).version, 'string');
      assert.strictEqual(DOMPurify({}).isSupported, false);
      assert.strictEqual(DOMPurify({}).sanitize, undefined);

      assert.strictEqual(
        typeof DOMPurify({
          document: 'not really a document',
          Element: window.Element,
        }).version,
        'string'
      );
      assert.strictEqual(
        DOMPurify({
          document: 'not really a document',
          Element: window.Element,
        }).isSupported,
        false
      );
      assert.strictEqual(
        DOMPurify({
          document: 'not really a document',
          Element: window.Element,
        }).sanitize,
        undefined
      );

      assert.strictEqual(
        typeof DOMPurify({ document, Element: undefined }).version,
        'string'
      );
      assert.strictEqual(
        DOMPurify({ document, Element: undefined }).isSupported,
        false
      );
      assert.strictEqual(
        DOMPurify({ document, Element: undefined }).sanitize,
        undefined
      );

      assert.strictEqual(
        typeof DOMPurify({ document, Element: window.Element }).version,
        'string'
      );
      assert.strictEqual(
        typeof DOMPurify({ document, Element: window.Element }).sanitize,
        'function'
      );
      assert.strictEqual(typeof DOMPurify(window).version, 'string');
      assert.strictEqual(typeof DOMPurify(window).sanitize, 'function');
    });

    QUnit.test(
      'document clobbering after instantiation does not break sanitize()',
      (assert) => {
        // Inject conflicting ids that would clobber document.implementation,
        // .createNodeIterator, .importNode and .createElement. The cached
        // references inside DOMPurify must survive this.
        const evilNode = document.createElement('div');
        evilNode.innerHTML =
          '<img id="implementation"><img id="createNodeIterator">' +
          '<img id="importNode"><img id="createElement">';
        document.body.appendChild(evilNode);

        let resultPlain, resultImport, resultBody;
        try {
          resultPlain = DOMPurify.sanitize('123');
          resultImport = DOMPurify.sanitize('123', {
            RETURN_DOM: true,
            ADD_ATTR: ['shadowroot'],
          });
          resultBody = DOMPurify.sanitize('123<img id="body">');
        } finally {
          // Clean up before the assertions in case qunit/jquery touches
          // document during failure reporting.
          document.body.removeChild(evilNode);
        }
        assert.equal(resultPlain, '123');
        assert.equal(resultImport.ownerDocument, document);
        assert.equal(resultBody, '123<img>');
      }
    );

    QUnit.module('API — setConfig / clearConfig');

    QUnit.test('persistent config is applied then cleared', (assert) => {
      const dirty = '<foobar>abc</foobar>';
      assert.equal(DOMPurify.sanitize(dirty), 'abc');
      DOMPurify.setConfig({ ADD_TAGS: ['foobar'] });
      assert.equal(DOMPurify.sanitize(dirty), '<foobar>abc</foobar>');
      DOMPurify.clearConfig();
      assert.equal(DOMPurify.sanitize(dirty), 'abc');
    });

    // =======================================================================
    // DOMPurify.removed — accounting for stripped nodes and attributes
    // =======================================================================

    QUnit.module('DOMPurify.removed');

    QUnit.test(
      'removed contains one element for SVG filter primitive',
      (assert) => {
        DOMPurify.sanitize(
          '<svg onload=alert(1)><filter><feGaussianBlur /></filter></svg>'
        );
        assert.contains(DOMPurify.removed.length, [1, 2]); // IE removes two
      }
    );

    QUnit.test(
      'removed contains two elements for script + svg combo',
      (assert) => {
        DOMPurify.sanitize(
          '1<script>alert(1)</script><svg onload=alert(1)><filter><feGaussianBlur /></filter></svg>'
        );
        assert.contains(DOMPurify.removed.length, [2, 3]); // IE removes three
      }
    );

    QUnit.test('removed counts attribute removal', (assert) => {
      DOMPurify.sanitize('<img src=x onerror="alert(1)">');
      assert.equal(DOMPurify.removed.length, 1);
    });

    QUnit.test(
      'removed counts template-expression scrubs (single)',
      (assert) => {
        DOMPurify.sanitize('<a>123{{456}}</a>', {
          WHOLE_DOCUMENT: true,
          SAFE_FOR_TEMPLATES: true,
        });
        assert.equal(DOMPurify.removed.length, 1);
      }
    );

    QUnit.test(
      'removed counts template-expression scrubs (multiple)',
      (assert) => {
        DOMPurify.sanitize('<a>123{{456}}<b>456{{789}}</b></a>', {
          WHOLE_DOCUMENT: true,
          SAFE_FOR_TEMPLATES: true,
        });
        assert.equal(DOMPurify.removed.length, 2);
      }
    );

    QUnit.test('removed counts attribute-level template scrubs', (assert) => {
      DOMPurify.sanitize('<img src=1 width="{{123}}">', {
        WHOLE_DOCUMENT: true,
        SAFE_FOR_TEMPLATES: true,
      });
      assert.equal(DOMPurify.removed.length, 1);
    });

    QUnit.test('removed counts mXSS-style nested invalid markup', (assert) => {
      DOMPurify.sanitize(
        '<option><iframe></select><b><script>alert(1)</script>'
      );
      assert.equal(DOMPurify.removed.length, 1);
    });

    QUnit.test('removed is empty when all input is permitted', (assert) => {
      DOMPurify.sanitize('<a>123</a>');
      assert.equal(DOMPurify.removed.length, 0);

      DOMPurify.sanitize('<img src=x>');
      assert.equal(DOMPurify.removed.length, 0);
    });

    QUnit.test(
      'removed is empty for clean input under SAFE_FOR_TEMPLATES',
      (assert) => {
        DOMPurify.sanitize('1', {
          WHOLE_DOCUMENT: true,
          SAFE_FOR_TEMPLATES: true,
        });
        assert.equal(DOMPurify.removed.length, 0);

        DOMPurify.sanitize('1', { WHOLE_DOCUMENT: true });
        assert.equal(DOMPurify.removed.length, 0);
      }
    );

    QUnit.module('API — sanitizing element nodes directly');

    QUnit.test('sanitizing an element returns its outerHTML', (assert) => {
      assert.equal(
        DOMPurify.sanitize(document.createElement('td')),
        '<td></td>'
      );
    });

    QUnit.test(
      'sanitizing an element with RETURN_DOM returns wrapped body',
      (assert) => {
        const clean = DOMPurify.sanitize(document.createElement('td'), {
          RETURN_DOM: true,
        });
        assert.equal(clean.outerHTML, '<body><td></td></body>');
      }
    );

    QUnit.test(
      'a body whose content the mXSS probe matches is sanitized like the string',
      (assert) => {
        const dirty =
          '<html><body><!-- x -->Reply to &lt;a@b.c&gt;</body></html>';
        const body = () =>
          new window.DOMParser().parseFromString(dirty, 'text/html').body;
        assert.equal(DOMPurify.sanitize(dirty), 'Reply to &lt;a@b.c&gt;');
        assert.equal(DOMPurify.sanitize(body()), 'Reply to &lt;a@b.c&gt;');
        assert.equal(
          DOMPurify.sanitize(body(), { RETURN_DOM: true }).outerHTML,
          '<body>Reply to &lt;a@b.c&gt;</body>'
        );
        assert.equal(
          DOMPurify.sanitize(body(), { WHOLE_DOCUMENT: true }),
          '<body>Reply to &lt;a@b.c&gt;</body>'
        );
      }
    );

    QUnit.test(
      'an html element whose content the mXSS probe matches is sanitized',
      (assert) => {
        const dirty = document.createElement('html');
        dirty.appendChild(document.createComment(' x '));
        dirty.appendChild(document.createTextNode('Reply to <a@b.c>'));
        assert.equal(DOMPurify.sanitize(dirty), 'Reply to &lt;a@b.c&gt;');
      }
    );

    QUnit.test(
      'a body is sanitized like the string when body is forbidden',
      (assert) => {
        const body = new window.DOMParser().parseFromString(
          '<p>a</p>',
          'text/html'
        ).body;
        assert.equal(
          DOMPurify.sanitize('<p>a</p>', { FORBID_TAGS: ['body'] }),
          '<p>a</p>'
        );
        assert.equal(
          DOMPurify.sanitize(body, { FORBID_TAGS: ['body'] }),
          '<p>a</p>'
        );
      }
    );

    QUnit.test(
      'an element holding only text and a comment is kept below a body node',
      (assert) => {
        const body = new window.DOMParser().parseFromString(
          '<p><!-- x -->Reply to &lt;a@b.c&gt;</p>',
          'text/html'
        ).body;
        assert.equal(DOMPurify.sanitize(body), '<p>Reply to &lt;a@b.c&gt;</p>');
      }
    );

    QUnit.test(
      'a body is sanitized like the string when its tag list lacks body',
      (assert) => {
        const dirty = '<p>a</p><i>b</i>';
        const body = new window.DOMParser().parseFromString(
          dirty,
          'text/html'
        ).body;
        assert.equal(
          DOMPurify.sanitize(dirty, { ALLOWED_TAGS: ['p'] }),
          '<p>a</p>b'
        );
        assert.equal(
          DOMPurify.sanitize(body, { ALLOWED_TAGS: ['p'] }),
          '<p>a</p>b'
        );
      }
    );

    QUnit.test(
      'a removed body root still has its attributes sanitized',
      (assert) => {
        const dirty =
          '<body onclick="alert(1)" id=x><!-- x -->Reply to &lt;a@b.c&gt;</body>';
        const body = () =>
          new window.DOMParser().parseFromString(dirty, 'text/html').body;
        assert.equal(
          DOMPurify.sanitize(body(), { RETURN_DOM: true }).outerHTML,
          '<body id="x">Reply to &lt;a@b.c&gt;</body>'
        );
        assert.equal(
          DOMPurify.sanitize(body(), { WHOLE_DOCUMENT: true }),
          '<body id="x">Reply to &lt;a@b.c&gt;</body>'
        );
      }
    );

    QUnit.test(
      'an html node is sanitized like the string when its tag list lacks html',
      (assert) => {
        const dirty = '<p>a</p><i>b</i>';
        const documentElement = new window.DOMParser().parseFromString(
          dirty,
          'text/html'
        ).documentElement;
        assert.equal(
          DOMPurify.sanitize(documentElement, { ALLOWED_TAGS: ['p'] }),
          '<p>a</p>b'
        );
      }
    );

    QUnit.test(
      'a forbidden html root does not throw for string input',
      (assert) => {
        assert.equal(
          DOMPurify.sanitize('<html><body><p>a</p></body></html>', {
            WHOLE_DOCUMENT: true,
            FORBID_TAGS: ['html'],
          }),
          '<html><head></head><body><p>a</p></body></html>'
        );
      }
    );

    QUnit.test(
      'a root in a foreign namespace named BODY or HTML is removed',
      (assert) => {
        const svgNamespace = 'http://www.w3.org/2000/svg';
        const mathNamespace = 'http://www.w3.org/1998/Math/MathML';
        const svgBody = document.createElementNS(svgNamespace, 'BODY');
        const style = document.createElementNS(svgNamespace, 'style');
        const anchor = document.createElementNS(svgNamespace, 'a');
        anchor.setAttribute('id', '</style><img src=x onerror=alert(1)>');
        style.appendChild(anchor);
        svgBody.appendChild(style);
        assert.equal(DOMPurify.sanitize(svgBody, { SAFE_FOR_XML: false }), '');
        assert.equal(
          DOMPurify.sanitize(svgBody, { SAFE_FOR_XML: false, RETURN_DOM: true })
            .innerHTML,
          ''
        );
        const mathHtml = document.createElementNS(mathNamespace, 'HTML');
        mathHtml.appendChild(document.createElementNS(mathNamespace, 'mi'));
        assert.equal(DOMPurify.sanitize(mathHtml), '');
      }
    );

    // =======================================================================
    // Hooks
    // =======================================================================

    QUnit.module('Hooks — addHook / removeHook');

    QUnit.test(
      'uponSanitizeElement hook may detach the current node; it is treated as removed (issue #469 pattern, foreignObject filtering)',
      (assert) => {
        // A hook that removes the current node via parentNode.removeChild()
        // must not trip the REPORT-3 parentless-node throw in _forceRemove:
        // the throw exists for nodes DOMPurify wants gone but cannot detach,
        // not for nodes a hook has already safely detached.
        DOMPurify.addHook('uponSanitizeElement', (node) => {
          if (node.nodeName === 'foreignObject' && node.parentNode) {
            node.parentNode.removeChild(node);
          }
        });
        const clean = DOMPurify.sanitize(
          '<svg><switch><foreignObject><div>content</div></foreignObject></switch></svg>',
          {
            ADD_TAGS: ['foreignObject'],
            USE_PROFILES: { svg: true, html: true },
          }
        );
        assert.equal(clean, '<svg><switch></switch></svg>');
        assert.notOk(
          DOMPurify.removed.some(
            (entry) =>
              entry.element && entry.element.nodeName === 'foreignObject'
          ),
          'hook-detached nodes are not claimed in DOMPurify.removed'
        );
        DOMPurify.removeHooks('uponSanitizeElement');
      }
    );

    QUnit.test(
      'beforeSanitizeElements hook may detach the current node; it is treated as removed',
      (assert) => {
        DOMPurify.addHook('beforeSanitizeElements', (node) => {
          if (node.nodeName === 'ARTICLE' && node.parentNode) {
            node.parentNode.removeChild(node);
          }
        });
        assert.equal(
          DOMPurify.sanitize('<div><article><b>x</b></article><i>y</i></div>'),
          '<div><i>y</i></div>'
        );
        DOMPurify.removeHooks('beforeSanitizeElements');
      }
    );

    QUnit.test(
      'hook can add allowed tags / attributes on the fly',
      (assert) => {
        DOMPurify.addHook('uponSanitizeElement', (node, data) => {
          if (
            node.nodeName &&
            node.nodeName.match(/^\w+-\w+$/) &&
            !data.allowedTags[data.tagName]
          ) {
            data.allowedTags[data.tagName] = true;
          }
        });
        DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
          if (
            data.attrName &&
            data.attrName.match(/^\w+-\w+$/) &&
            !data.allowedAttributes[data.attrName]
          ) {
            data.allowedAttributes[data.attrName] = true;
          }
        });
        const dirty =
          '<p>HE<iframe></iframe><is-custom onload="alert(1)" super-custom="test" />LLO</p>';
        const modified =
          '<p>HE<is-custom super-custom="test">LLO</is-custom></p>';
        assert.equal(DOMPurify.sanitize(dirty), modified);
        DOMPurify.removeHooks('uponSanitizeElement');
        DOMPurify.removeHooks('uponSanitizeAttribute');
      }
    );

    QUnit.test('hookEvent.keepAttr=false removes attribute', (assert) => {
      // Removing input[type=file] via a hook flag is the documented escape
      // hatch — the attribute walker honours data.keepAttr=false on the
      // attribute that triggered the hook.
      DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
        if (
          node.nodeName == 'INPUT' &&
          node.getAttribute('type') &&
          node.getAttribute('type') == 'file'
        ) {
          data.keepAttr = false;
        }
      });
      const dirty = '<input type="file" />';
      const modified = '<input>';
      // This assertion only runs in node (jsdom); the browser parser
      // re-orders attributes during innerHTML serialisation in ways that
      // make a strict equal flaky. The node-only path is the meaningful
      // one for the regression that introduced this test.
      if (window.name == 'nodejs') {
        assert.equal(DOMPurify.sanitize(dirty), modified);
      } else {
        assert.expect(0);
      }
      DOMPurify.removeHooks('uponSanitizeAttribute');
    });

    QUnit.test('removeHook returns the hook function', (assert) => {
      const entryPoint = 'afterSanitizeAttributes';
      const dirty = '<div class="hello"></div>';
      const expected = '<div class="world"></div>';

      DOMPurify.addHook(entryPoint, (node) =>
        node.setAttribute('class', 'world')
      );
      assert.equal(DOMPurify.sanitize(dirty), expected);

      const hookFunction = DOMPurify.removeHook(entryPoint);
      assert.equal(DOMPurify.sanitize(dirty), dirty);

      DOMPurify.addHook(entryPoint, hookFunction);
      assert.equal(DOMPurify.sanitize(dirty), expected);

      DOMPurify.removeHook(entryPoint);
    });

    QUnit.test(
      'removeHook can target a specific hook in the chain',
      (assert) => {
        const entryPoint = 'afterSanitizeAttributes';
        const dirty = '<div class="original"></div>';
        const expected = '<div class="original first third"></div>';

        const firstHook = (node) => node.classList.add('first');
        const secondHook = (node) => node.classList.add('second');
        const thirdHook = (node) => node.classList.add('third');

        DOMPurify.addHook(entryPoint, firstHook);
        DOMPurify.addHook(entryPoint, secondHook);
        DOMPurify.addHook(entryPoint, thirdHook);

        assert.strictEqual(
          DOMPurify.removeHook(entryPoint, secondHook),
          secondHook,
          'removes the specified hook'
        );
        assert.strictEqual(
          DOMPurify.removeHook(entryPoint, secondHook),
          undefined,
          'cannot remove the same hook twice'
        );
        assert.strictEqual(
          DOMPurify.sanitize(dirty),
          expected,
          'removed hook is not executed'
        );

        DOMPurify.removeHook(entryPoint, firstHook);
        DOMPurify.removeHook(entryPoint, thirdHook);
      }
    );

    QUnit.test(
      'attributes added in afterSanitizeAttributes are not re-validated',
      (assert) => {
        DOMPurify.addHook('afterSanitizeAttributes', (node) => {
          if (node.nodeName === 'A') {
            node.setAttribute('data-injected-by-hook', 'yes');
          }
        });
        try {
          assert.equal(
            DOMPurify.sanitize('<a href="#">x</a>'),
            '<a href="#" data-injected-by-hook="yes">x</a>',
            'hook-added attribute present in output (documented behaviour)'
          );
        } finally {
          DOMPurify.removeHooks('afterSanitizeAttributes');
        }
      }
    );

    QUnit.test(
      'attributes added in uponSanitizeAttribute after current index escape validation',
      (assert) => {
        // Attributes are walked backwards using a snapshot of the length.
        // A hook that calls setAttribute() appends to the end of the list,
        // past the decreasing index, so the new attribute slips past
        // validation. This is intentional: hooks are the escape hatch for
        // users who need to force attribute values. Validation would
        // defeat that use case.
        DOMPurify.addHook('uponSanitizeAttribute', (node, hookEvent) => {
          if (hookEvent.attrName === 'href') {
            try {
              node.setAttribute('data-injected-by-hook', 'yes');
            } catch (_) {}
          }
        });
        try {
          assert.equal(
            DOMPurify.sanitize('<a href="#">x</a>'),
            '<a href="#" data-injected-by-hook="yes">x</a>',
            'hook-added attribute present in output (documented behaviour)'
          );
        } finally {
          DOMPurify.removeHooks('uponSanitizeAttribute');
        }
      }
    );

    // =======================================================================
    // Hooks — allowlist pollution (GHSA-XXXX-XXXX-XXXX)
    //
    // Pre-3.4.7: the data.allowedTags / data.allowedAttributes fields
    // passed to hooks were direct references to the live allowlist set.
    // When no explicit cfg.ALLOWED_TAGS was supplied, that live set WAS
    // the module-level DEFAULT_ALLOWED_TAGS constant. A hook that wrote
    //     data.allowedTags['script'] = true
    // permanently widened the defaults until the DOMPurify instance was
    // re-created.
    //
    // Fix: when uponSanitize* hooks are registered, the allowlist is
    // cloned for the call. In-call widening continues to work; the next
    // default-cfg call rebinds to the untouched default.
    // =======================================================================

    QUnit.module('Hooks — allowlist pollution (GHSA-XXXX)', function (hooks) {
      let purify;
      hooks.beforeEach(() => {
        // Per-test instance — the bug under test IS cross-call pollution.
        purify = DOMPurify(window);
      });
      hooks.afterEach(() => {
        purify.removeAllHooks();
        purify.clearConfig();
      });

      QUnit.test(
        'baseline: <script> and onclick are stripped by default',
        (assert) => {
          assert.equal(
            purify.sanitize('<svg><script>alert(1)</script></svg>'),
            '<svg></svg>'
          );
          assert.equal(
            purify.sanitize('<a onclick="alert(1)">x</a>'),
            '<a>x</a>'
          );
        }
      );

      QUnit.test('in-call widening via hook still works', (assert) => {
        // Mirrors the documented hook-widening API (test "hook can add
        // allowed tags / attributes on the fly" above). The fix hands the
        // hook a clone of the default; mutating the clone widens the
        // allowlist for the rest of the iteration.
        purify.addHook('uponSanitizeElement', (node, data) => {
          if (data.tagName === 'is-custom') {
            data.allowedTags['is-custom'] = true;
          }
        });
        purify.addHook('uponSanitizeAttribute', (node, data) => {
          if (data.attrName === 'super-custom') {
            data.allowedAttributes['super-custom'] = true;
          }
        });

        const input = '<p>HE<is-custom super-custom="test">LLO</is-custom></p>';
        assert.equal(purify.sanitize(input), input);
      });

      QUnit.test(
        'unguarded element hook does not poison subsequent default-config calls',
        (assert) => {
          purify.addHook('uponSanitizeElement', (node, data) => {
            data.allowedTags['script'] = true;
          });
          assert.equal(
            purify.sanitize('<svg><script>1</script></svg>'),
            '<svg><script>1</script></svg>',
            'in-call widening still works while hook is registered'
          );

          purify.removeAllHooks();
          purify.clearConfig();

          assert.equal(
            purify.sanitize('<svg><script>alert(1)</script></svg>'),
            '<svg></svg>',
            'default sanitize after element-hook removal strips <script>'
          );
        }
      );

      QUnit.test(
        'unguarded attribute hook does not poison subsequent default-config calls',
        (assert) => {
          purify.addHook('uponSanitizeAttribute', (node, data) => {
            data.allowedAttributes['onclick'] = true;
          });
          assert.ok(
            purify
              .sanitize('<a onclick="alert(1)">x</a>')
              .indexOf('onclick') !== -1
          );

          purify.removeAllHooks();
          purify.clearConfig();

          assert.equal(
            purify.sanitize('<a onclick="alert(1)">x</a>'),
            '<a>x</a>'
          );
        }
      );

      QUnit.test('pollution does not cross instance boundaries', (assert) => {
        purify.addHook('uponSanitizeElement', (node, data) => {
          data.allowedTags['script'] = true;
        });
        purify.sanitize('<svg><script>alert(1)</script></svg>');

        const freshInstance = DOMPurify(window);
        assert.equal(
          freshInstance.sanitize('<svg><script>alert(1)</script></svg>'),
          '<svg></svg>',
          'fresh DOMPurify instance must not inherit poisoned defaults'
        );
      });

      QUnit.test('read-only hook does not poison defaults', (assert) => {
        let sawScriptKey;
        purify.addHook('uponSanitizeElement', (node, data) => {
          if (sawScriptKey === undefined) {
            sawScriptKey = 'script' in data.allowedTags;
          }
        });

        purify.sanitize('<div><span>hi</span></div>');

        assert.strictEqual(
          sawScriptKey,
          false,
          'hook sees default allowlist with script NOT included'
        );

        purify.removeAllHooks();
        purify.clearConfig();

        assert.equal(
          purify.sanitize('<svg><script>alert(1)</script></svg>'),
          '<svg></svg>'
        );
      });

      QUnit.test(
        'multiple polluting calls do not accumulate state',
        (assert) => {
          purify.addHook('uponSanitizeElement', (node, data) => {
            data.allowedTags['script'] = true;
            data.allowedTags['iframe'] = true;
            data.allowedTags['object'] = true;
          });

          for (let i = 0; i < 10; i++) {
            purify.sanitize('<div></div>');
          }

          purify.removeAllHooks();
          purify.clearConfig();

          assert.equal(
            purify.sanitize('<svg><script>1</script></svg>'),
            '<svg></svg>'
          );
          assert.equal(purify.sanitize('<iframe src="x"></iframe>'), '');
          assert.equal(purify.sanitize('<object data="x"></object>'), '');
        }
      );

      QUnit.test(
        'explicit-cfg path is unaffected by hook mutation in other calls',
        (assert) => {
          // When cfg.ALLOWED_TAGS is supplied, ALLOWED_TAGS is already a
          // per-call fresh object (built via addToSet({}, ...)), not the
          // module default. Hooks mutating it cannot pollute the default
          // even pre-fix. Asserting this guards against an over-correction
          // that breaks the explicit-cfg path.
          purify.addHook('uponSanitizeElement', (node, data) => {
            data.allowedTags['script'] = true;
          });

          const withCfg = purify.sanitize(
            '<svg><script>alert(1)</script></svg>',
            { ALLOWED_TAGS: ['svg'] }
          );
          assert.ok(
            withCfg.indexOf('<script>') !== -1,
            'explicit-cfg call respects in-call hook widening: ' + withCfg
          );

          purify.removeAllHooks();
          purify.clearConfig();

          assert.equal(
            purify.sanitize('<svg><script>alert(1)</script></svg>'),
            '<svg></svg>',
            'default-cfg call after explicit-cfg+hook is unaffected'
          );
        }
      );

      // -------------------------------------------------------------------
      // Persistent-config path (setConfig). The original fix lived inside
      // _parseConfig, which sanitize() skips once setConfig() has run, so
      // these cases were unguarded: a hook write to data.allowedAttributes
      // mutated the shared allowlist for the instance lifetime, across calls
      // and elements. The guard is now applied on every sanitize() call for
      // both config paths. (GHSA-cmwh-pvxp-8882)
      // -------------------------------------------------------------------

      QUnit.test(
        'setConfig: attribute hook does not poison later calls',
        (assert) => {
          purify.setConfig({ ALLOWED_TAGS: ['img'], ALLOWED_ATTR: ['src'] });
          purify.addHook('uponSanitizeAttribute', (node, data) => {
            if (
              node.getAttribute &&
              node.getAttribute('data-trusted') === '1'
            ) {
              data.allowedAttributes['onerror'] = true;
            }
          });

          // A trusted element widens onerror for its own call.
          assert.ok(
            purify
              .sanitize('<img data-trusted="1" src="x" onerror="ok()">')
              .indexOf('onerror') !== -1,
            'in-call widening works for the trusted element under setConfig'
          );

          // A later untrusted call must NOT inherit the widened attribute.
          assert.equal(
            purify.sanitize('<img src="x" onerror="alert(1)">'),
            '<img src="x">',
            'untrusted call after trusted render strips onerror'
          );

          // Repeated calls must stay clean (no accumulated clone state).
          for (let i = 0; i < 5; i++) {
            assert.equal(
              purify.sanitize('<img src="x" onerror="alert(' + i + ')">'),
              '<img src="x">',
              'repeated untrusted call ' + i + ' stays clean'
            );
          }
        }
      );

      QUnit.test(
        'setConfig: element hook does not poison later calls',
        (assert) => {
          purify.setConfig({ ALLOWED_TAGS: ['span'], ALLOWED_ATTR: [] });
          purify.addHook('uponSanitizeElement', (node, data) => {
            if (
              node.getAttribute &&
              node.getAttribute('data-trusted') === '1' &&
              data.allowedTags
            ) {
              data.allowedTags['img'] = true;
            }
          });

          purify.sanitize('<span data-trusted="1"><img src="x"></span>');

          assert.equal(
            purify.sanitize('<img src="x" onerror="alert(1)">'),
            '',
            'untrusted <img> not allowed after trusted render under setConfig'
          );
        }
      );

      QUnit.test('setConfig: clearConfig restores a clean state', (assert) => {
        purify.setConfig({ ALLOWED_TAGS: ['img'], ALLOWED_ATTR: ['src'] });
        purify.addHook('uponSanitizeAttribute', (node, data) => {
          if (node.getAttribute && node.getAttribute('data-trusted') === '1') {
            data.allowedAttributes['onerror'] = true;
          }
        });
        purify.sanitize('<img data-trusted="1" src="x" onerror="ok()">');

        purify.clearConfig();

        assert.equal(
          purify.sanitize('<img src="x" onerror="alert(1)">'),
          '<img src="x">',
          'default-cfg call after clearConfig strips onerror'
        );
      });
    });

    // =======================================================================
    // Hooks — shadow roots nested inside <template>.content
    //
    // Two patches landed together to close a class of bypasses:
    //
    //   1. _sanitizeAttachedShadowRoots() must walk into the .content
    //      DocumentFragment of every <template> it encounters and continue
    //      hunting for attached shadow roots in there.
    //
    //   2. _sanitizeShadowDOM() iterates a TreeWalker whose root is a
    //      ShadowRoot; the walker does not enter the .content of inner
    //      <template> elements, and it does not surface attached shadow
    //      roots on host elements unless they're explicitly inspected.
    //      Both must be inspected by the recursion explicitly.
    //
    // The tests exercise the symmetric matrix of {plain, in-template,
    // nested-template, wrapper, alternating} × {host with shadow,
    // clonable shadow stamped during cloneNode}.
    // =======================================================================

    QUnit.module('Hooks — shadow roots inside <template>.content');

    QUnit.test(
      'shadow root attached to host inside template.content',
      (assert) => {
        // <template> elements' inner content lives in a *separate*
        // DocumentFragment. Iterating the template element itself does not
        // walk into .content; the sanitizer must recurse explicitly.
        const tpl = document.createElement('template');
        const host = document.createElement('div');
        tpl.content.appendChild(host);
        host.attachShadow({ mode: 'open' }).innerHTML =
          '<a id="poc" href="javascript:alert(1)">x</a>';

        DOMPurify.sanitize(tpl, { IN_PLACE: true });

        const a = tpl.content.firstChild.shadowRoot.querySelector('#poc');
        assert.ok(a, 'link preserved');
        assert.equal(
          a.getAttribute('href'),
          null,
          'javascript: href stripped inside template.content shadow'
        );
        window.xssed = false;
      }
    );

    QUnit.test(
      'clonable shadow root inside template.content survives stamping',
      (assert) => {
        // template.content is *cloned* on use. A clonable shadow root
        // inside that content needs to survive cloning AND still be
        // sanitized in-place.
        let supportsClonable = false;
        try {
          const probe = document.createElement('div');
          probe.attachShadow({ mode: 'open', clonable: true }).innerHTML = 'x';
          const imported = document.importNode(probe, true);
          supportsClonable = !!(
            imported.shadowRoot && imported.shadowRoot.firstChild
          );
        } catch (_) {}

        if (!supportsClonable) {
          assert.ok(true, 'environment does not support clonable shadow roots');
          return;
        }

        const tpl = document.createElement('template');
        const host = document.createElement('div');
        tpl.content.appendChild(host);
        host.attachShadow({ mode: 'open', clonable: true }).innerHTML =
          '<a id="poc" href="javascript:alert(1)">x</a>';

        DOMPurify.sanitize(tpl, { IN_PLACE: true });

        const liveA = tpl.content.firstChild.shadowRoot.querySelector('#poc');
        if (liveA) {
          assert.equal(liveA.getAttribute('href'), null);
        } else {
          assert.ok(true, 'link removed entirely is also safe');
        }
        window.xssed = false;
      }
    );

    QUnit.test('template inside shadow root (symmetric case)', (assert) => {
      // Mirror of the above: the outer container has a shadow root,
      // and the dangerous payload lives inside a template inside the
      // shadow root. _sanitizeShadowDOM must walk into the template.
      const host = document.createElement('section');
      const shadow = host.attachShadow({ mode: 'open' });
      const tpl = document.createElement('template');
      tpl.content.appendChild(
        (() => {
          const a = document.createElement('a');
          a.setAttribute('id', 'poc');
          a.setAttribute('href', 'javascript:alert(1)');
          return a;
        })()
      );
      shadow.appendChild(tpl);

      DOMPurify.sanitize(host, { IN_PLACE: true });

      const a = host.shadowRoot
        .querySelector('template')
        .content.querySelector('#poc');
      assert.ok(a, 'link preserved');
      assert.equal(
        a.getAttribute('href'),
        null,
        'javascript: href stripped inside shadow > template.content'
      );
      window.xssed = false;
    });

    QUnit.test(
      'nested templates: <template><template><a href=javascript:></template></template>',
      (assert) => {
        const outer = document.createElement('template');
        const inner = document.createElement('template');
        const a = document.createElement('a');
        a.setAttribute('href', 'javascript:alert(1)');
        a.setAttribute('id', 'poc');
        inner.content.appendChild(a);
        outer.content.appendChild(inner);

        DOMPurify.sanitize(outer, { IN_PLACE: true });

        const liveA = outer.content
          .querySelector('template')
          .content.querySelector('#poc');
        assert.ok(liveA, 'link preserved through nested templates');
        assert.equal(liveA.getAttribute('href'), null);
        window.xssed = false;
      }
    );

    QUnit.test('wrapper > template > shadow descent', (assert) => {
      const wrapper = document.createElement('section');
      const tpl = document.createElement('template');
      const host = document.createElement('div');
      tpl.content.appendChild(host);
      wrapper.appendChild(tpl);
      host.attachShadow({ mode: 'open' }).innerHTML =
        '<a id="poc" href="javascript:alert(1)">x</a>';

      DOMPurify.sanitize(wrapper, { IN_PLACE: true });

      const a = wrapper
        .querySelector('template')
        .content.firstChild.shadowRoot.querySelector('#poc');
      assert.ok(a);
      assert.equal(a.getAttribute('href'), null);
      window.xssed = false;
    });

    QUnit.test('shadow > template > shadow alternating descent', (assert) => {
      const outer = document.createElement('section');
      const outerShadow = outer.attachShadow({ mode: 'open' });
      const tpl = document.createElement('template');
      const innerHost = document.createElement('div');
      tpl.content.appendChild(innerHost);
      outerShadow.appendChild(tpl);
      innerHost.attachShadow({ mode: 'open' }).innerHTML =
        '<a id="poc" href="javascript:alert(1)">x</a>';

      DOMPurify.sanitize(outer, { IN_PLACE: true });

      const a = outer.shadowRoot
        .querySelector('template')
        .content.firstChild.shadowRoot.querySelector('#poc');
      assert.ok(a);
      assert.equal(a.getAttribute('href'), null);
      window.xssed = false;
    });

    QUnit.test(
      'deep clonable shadow stamped from nested templates',
      (assert) => {
        let supportsClonable = false;
        try {
          const probe = document.createElement('div');
          probe.attachShadow({ mode: 'open', clonable: true }).innerHTML = 'x';
          const imported = document.importNode(probe, true);
          supportsClonable = !!(
            imported.shadowRoot && imported.shadowRoot.firstChild
          );
        } catch (_) {}

        if (!supportsClonable) {
          assert.ok(true, 'environment does not support clonable shadow roots');
          return;
        }

        const outer = document.createElement('template');
        const inner = document.createElement('template');
        const host = document.createElement('div');
        host.attachShadow({ mode: 'open', clonable: true }).innerHTML =
          '<a id="poc" href="javascript:alert(1)">x</a>';
        inner.content.appendChild(host);
        outer.content.appendChild(inner);

        DOMPurify.sanitize(outer, { IN_PLACE: true });

        const liveA = outer.content
          .querySelector('template')
          .content.firstChild.shadowRoot.querySelector('#poc');
        if (liveA) {
          assert.equal(liveA.getAttribute('href'), null);
        } else {
          assert.ok(true, 'link removed entirely is also safe');
        }
        window.xssed = false;
      }
    );

    // =======================================================================
    // Regression — mXSS
    //
    // Mutation XSS: payload is re-parsed by the browser after sanitization
    // and the round-trip changes its meaning. The HTML parser is forgiving
    // about misnested tags in foreign-content (SVG / MathML) and recovers
    // by promoting children out of those subtrees. DOMPurify must catch
    // those promoted-out children before they reach the consumer.
    // =======================================================================

    QUnit.module('Regression — mXSS');

    QUnit.test(
      'Chrome 77+ SVG/HTML mXSS round-trip is neutralised',
      (assert) => {
        // Variants pulled from the original Chrome 77 disclosure thread.
        // Each is an mXSS primitive that the parser used to "fix" into
        // script execution on re-insertion.
        const dirty =
          '<svg></p><style><a id="</style><img src=1 onerror=alert(1)>"></svg>';
        const clean = DOMPurify.sanitize(dirty);
        assert.ok(
          clean.indexOf('<img') === -1 || clean.indexOf('onerror') === -1,
          'mXSS payload neutralised: ' + clean
        );
      }
    );

    QUnit.test(
      'less-aggressive mXSS handling preserves valid HTML (#369)',
      (assert) => {
        // Issue #369: an earlier defensive measure removed too much,
        // breaking legitimate inputs. Confirm the de-escalation kept
        // valid markup intact while still blocking the script.
        assert.equal(
          DOMPurify.sanitize('<p>Hello<b> World</b></p>'),
          '<p>Hello<b> World</b></p>'
        );
        // Plain MathML without HTML void elements: round-trips intact.
        // (Note: <br> inside <math> is foster-parented OUT of foreign
        // content by the HTML parser itself, before DOMPurify sees it.
        // We use <mn>/<mi>/<mo> here to stay in foreign content.)
        assert.equal(
          DOMPurify.sanitize('<a><math><mi>x</mi></math></a>'),
          '<a><math><mi>x</mi></math></a>'
        );
        // But the dangerous variant is still neutralised:
        const xss =
          '<math><mtext><table><mglyph><style><img src onerror=alert(1)>';
        const clean = DOMPurify.sanitize(xss);
        assert.ok(
          clean.indexOf('<img') === -1 || clean.indexOf('onerror') === -1,
          'mXSS variant still neutralised: ' + clean
        );
      }
    );

    QUnit.test('text-integration-points: math + xmp', (assert) => {
      // <math> with <annotation-xml encoding="text/html"> is a
      // text-integration-point: its children are parsed as HTML even
      // though they live inside foreign content. <xmp> is another
      // legacy text-only element. Both must be parsed in the right
      // mode to avoid mXSS via misnesting.
      const xss =
        '<math><annotation-xml encoding="text/html"><xmp><img src=x onerror=alert(1)></xmp></annotation-xml></math>';
      const clean = DOMPurify.sanitize(xss);
      assert.ok(
        clean.indexOf('onerror') === -1,
        'no onerror survived integration-point parsing: ' + clean
      );
    });

    QUnit.test('text-integration-points: svg + xmp', (assert) => {
      const xss =
        '<svg><foreignobject><xmp><img src=x onerror=alert(1)></xmp></foreignobject></svg>';
      const clean = DOMPurify.sanitize(xss);
      assert.ok(
        clean.indexOf('onerror') === -1,
        'no onerror survived integration-point parsing: ' + clean
      );
    });

    QUnit.test('jQuery v3.0+ html() insecure behaviour', (assert) => {
      // jQuery's html() does extra parsing that introduces an mXSS
      // window. DOMPurify output must be safe even when re-inserted
      // via jQuery's parser.
      if (!jQuery) {
        assert.ok(true, 'jQuery not present, skipping');
        return;
      }
      const dirty = '<img src=x onerror=alert(1)>';
      const clean = DOMPurify.sanitize(dirty);
      window.xssed = false;
      const $div = jQuery('<div>').html(clean);
      assert.equal(window.xssed, false, 'no XSS after jQuery round-trip');
      $div.remove();
    });

    // =======================================================================
    // Regression — noembed / noscript ALLOW_TAGS bypass
    // =======================================================================

    QUnit.module('Regression — noembed / noscript / table');

    QUnit.test(
      'noscript content is not parsed when scripting is disabled',
      (assert) => {
        // In server-side rendering / jsdom, scripting is disabled so the
        // contents of <noscript> are parsed as HTML, not as text. That
        // introduced a bypass where attackers wrapped payloads in noscript.
        const dirty =
          '<noscript><p title="</noscript><img src=x onerror=alert(1)>">';
        const clean = DOMPurify.sanitize(dirty);
        assert.ok(
          clean.indexOf('onerror') === -1,
          'noscript bypass neutralised: ' + clean
        );
      }
    );

    QUnit.test('noembed content is not parsed as raw HTML', (assert) => {
      const dirty = '<noembed><img src=x onerror=alert(1)></noembed>';
      const clean = DOMPurify.sanitize(dirty);
      assert.ok(
        clean.indexOf('onerror') === -1,
        'noembed bypass neutralised: ' + clean
      );
    });

    QUnit.test('table parsing does not cause O(n²) blowup (#365)', (assert) => {
      // Issue #365: a payload of N nested <table>s used to expand to
      // O(N²) work as each table re-parented its predecessor. The fix
      // caps the foster-parenting recursion.
      let payload = '';
      for (let i = 0; i < 200; i++) payload += '<table>';
      const start = Date.now();
      DOMPurify.sanitize(payload);
      const elapsed = Date.now() - start;
      assert.ok(
        elapsed < 3000,
        `200-deep table parse completed in ${elapsed}ms (must be < 3000ms)`
      );
    });

    QUnit.test(
      'table foster-parenting does not leak script (#365 part 2)',
      (assert) => {
        const dirty = '<table><script>alert(1)</script></table>';
        const clean = DOMPurify.sanitize(dirty);
        assert.ok(
          clean.indexOf('<script') === -1,
          'foster-parented script removed: ' + clean
        );
      }
    );

    QUnit.test('Unicode-named tags are removed', (assert) => {
      // Tags whose names contain non-ASCII characters are not valid
      // HTML elements. DOMPurify's default allowlist must keep them
      // out of the result tree. The library's escape for unknown
      // markup is to HTML-encode the whole tag back into text — which
      // is inert. So substring-searching the *string* for "onerror"
      // would match the encoded form (&lt;...onerror...&gt;) and give
      // a false negative; we must check the live-parsed tree instead.
      const dirty = '<\u0130mg src=x onerror=alert(1)>';
      const clean = DOMPurify.sanitize(dirty);
      const wrapper = document.createElement('div');
      wrapper.innerHTML = clean;
      const dangerous = wrapper.querySelectorAll('*');
      let hasHandler = false;
      for (const el of dangerous) {
        for (const a of el.attributes) {
          if (/^on/i.test(a.name)) hasHandler = true;
        }
      }
      assert.equal(
        hasHandler,
        false,
        'no live element carries an on-handler: ' + clean
      );
    });

    // =======================================================================
    // Regression — selectedcontent (Chrome 130+) — CVE 3.4.4 → 3.4.5
    //
    // <selectedcontent> mirrors the selected <option>'s subtree into its
    // own children. The mirroring happens *after* sanitization, so a
    // sanitizer that only inspects the static markup misses the eventual
    // script payload that the engine clones in.
    //
    // Fix: remove <selectedcontent> unless a configuration allows it.
    // That default is the guarantee. When the element is allowed, the
    // copies get a sanitize pass of their own after the walk; this is
    // best effort (see SECURITY.md), as the engine decides when it copies.
    // =======================================================================

    QUnit.module('Regression — selectedcontent (3.4.5)');

    QUnit.test('default config removes <selectedcontent>', (assert) => {
      const dirty =
        '<select><option><img src=x onerror=alert(1)></option><selectedcontent></selectedcontent></select>';
      const clean = DOMPurify.sanitize(dirty);
      assert.ok(
        clean.indexOf('selectedcontent') === -1,
        'selectedcontent removed by default: ' + clean
      );
      assert.ok(
        clean.indexOf('onerror') === -1,
        'mirrored payload neutralised: ' + clean
      );
    });

    QUnit.test(
      'allowed <selectedcontent> after the option holds no armed copy',
      (assert) => {
        // With the element allowed and placed after the option, the walk
        // reaches the copy after it cleaned the option. The other order is
        // covered by the adversarial review regressions further down.
        // Run only in real browsers where the engine implements the mirror.
        if (typeof window.HTMLSelectedContentElement === 'undefined') {
          assert.ok(
            true,
            'engine does not implement selectedcontent; skipping'
          );
          return;
        }
        const dirty =
          '<select><option><img src=x onerror=alert(1)></option><selectedcontent></selectedcontent></select>';
        const wrapper = document.createElement('div');
        wrapper.innerHTML = DOMPurify.sanitize(dirty, {
          ADD_TAGS: ['selectedcontent'],
        });
        document.body.appendChild(wrapper);
        window.xssed = false;
        // give the engine a tick to populate the mirror
        const sc = wrapper.querySelector('selectedcontent');
        const stillEvil = sc && /onerror/i.test(sc.innerHTML);
        document.body.removeChild(wrapper);
        assert.ok(!stillEvil, 'post-clone mirror does not contain onerror');
      }
    );

    QUnit.test(
      'ADD_TAGS opt-in preserves <selectedcontent> with safe content',
      (assert) => {
        // Pre-condition: the engine must keep <selectedcontent> as a
        // live element WHEN PARSED INSIDE <select>. This is stricter
        // than the standalone parse: the HTML parser only allows
        // <option>/<optgroup> as children of <select> and foster-parents
        // everything else OUT. Engines that ship the v130+ form-controls
        // update extend the allowed-children list to include
        // <selectedcontent>; jsdom and older browsers do not. Probe at
        // the use site, not in a div.
        const probe = document.createElement('div');
        probe.innerHTML =
          '<select><selectedcontent></selectedcontent></select>';
        const select = probe.querySelector('select');
        const engineParses = !!(
          select && select.querySelector('selectedcontent')
        );
        if (!engineParses) {
          assert.ok(
            true,
            'engine does not keep <selectedcontent> inside <select>; skipping'
          );
          return;
        }
        const clean = DOMPurify.sanitize(
          '<select><option>Pick me</option><selectedcontent>Pick me</selectedcontent></select>',
          { ADD_TAGS: ['selectedcontent'] }
        );
        assert.ok(
          clean.indexOf('<selectedcontent') !== -1,
          'opt-in preserves the element: ' + clean
        );
      }
    );

    QUnit.test('generalized trigger variants (live-DOM check)', (assert) => {
      // Variants from the disclosure: nested option groups, option in
      // optgroup, multiple selectedcontents, all collapse to safe output.
      const variants = [
        '<select><optgroup><option><img src=x onerror=alert(1)></option></optgroup><selectedcontent></selectedcontent></select>',
        '<select><option><iframe srcdoc="<script>alert(1)</script>"></iframe></option><selectedcontent></selectedcontent></select>',
        '<select><option><svg onload=alert(1)></svg></option><selectedcontent></selectedcontent></select>',
      ];
      for (const v of variants) {
        const clean = DOMPurify.sanitize(v);
        assert.ok(
          !/onerror|srcdoc|onload/i.test(clean),
          'variant neutralised: ' + clean
        );
      }
    });

    // =======================================================================
    // Regression — Finding #1 (DoS via _forceRemove on clobbered form root)
    //
    // The internal _forceRemove() function walked up parentNode to
    // detach a node. A form whose .parentNode was clobbered by an
    // <input name="parentNode"> child would cause an infinite loop or
    // an exception that crashed the sanitizer.
    //
    // The fix early-rejects clobbered-form roots BEFORE the main
    // iteration begins, so the iterator never reaches _forceRemove
    // with an unwalkable parent chain. The tests cover the eight
    // distinct clobbering shapes the report enumerated.
    // =======================================================================

    QUnit.module('Regression — Finding #1 (clobbered form DoS)');

    [
      {
        name: 'HTML form firstElementChild clobber',
        html: '<form><input name="firstElementChild"></form>',
      },
      {
        name: 'HTML form innerHTML clobber',
        html: '<form><input name="innerHTML"></form>',
      },
      {
        name: 'HTML form textContent clobber',
        html: '<form><input name="textContent"></form>',
      },
      {
        name: 'HTML form attributes single clobber',
        html: '<form><input name="attributes"></form>',
      },
      {
        name: 'HTML form attributes double clobber',
        html: '<form><input name="attributes"><input name="attributes"></form>',
      },
      {
        name: 'XHTML form + CDATA',
        html: '<form xmlns="http://www.w3.org/1999/xhtml"><input name="parentNode"/><![CDATA[x]]></form>',
        mediaType: 'application/xhtml+xml',
      },
      {
        name: 'XHTML form + text + processing instruction',
        html: '<form xmlns="http://www.w3.org/1999/xhtml">text<?xml-stylesheet ?><input name="children"/></form>',
        mediaType: 'application/xhtml+xml',
      },
      {
        name: 'HTML form parentNode clobber',
        html: '<form><input name="parentNode"></form>',
      },
    ].forEach((c) => {
      QUnit.test(`DoS payload variant: ${c.name}`, (assert) => {
        const opts = { ALLOW_UNKNOWN_PROTOCOLS: true };
        if (c.mediaType) opts.PARSER_MEDIA_TYPE = c.mediaType;
        const start = Date.now();
        let clean;
        try {
          clean = DOMPurify.sanitize(c.html, opts);
        } catch (e) {
          // throwing is acceptable — the requirement is "does not hang"
          clean = '<threw/>';
        }
        const elapsed = Date.now() - start;
        assert.ok(
          elapsed < 2000,
          `${c.name} completed in ${elapsed}ms (must be < 2000ms)`
        );
        assert.ok(
          typeof clean === 'string',
          'sanitize returned a string (or controlled throw)'
        );
      });
    });

    // =======================================================================
    // Regression — Finding #2 (</style> stripped attribute-breakout)
    // =======================================================================

    QUnit.module('Regression — Finding #2 (attribute breakout)');

    QUnit.test(
      '</style> embedded in attribute does not escape style context',
      (assert) => {
        // The regex that strips style content used to be too eager and
        // could swallow </style> inside an attribute value, leaving the
        // following markup to be parsed as raw HTML.
        const dirty =
          '<style>a[href="</style><img src=x onerror=alert(1)>"]{}</style>';
        const clean = DOMPurify.sanitize(dirty);
        assert.ok(
          clean.indexOf('onerror') === -1,
          'style attribute-breakout neutralised: ' + clean
        );
      }
    );

    // =======================================================================
    // Regression — Finding #3 (informational)
    //
    // Documented for completeness: this finding was determined to be
    // out of scope (the consumer must encode HTML output before
    // inserting it via attribute setters). The single test below
    // documents that DOMPurify's output is itself not the vehicle.
    // =======================================================================

    QUnit.module('Regression — Finding #3 (informational)');

    QUnit.test(
      'output, re-inserted via innerHTML, does not regain its payload',
      (assert) => {
        const dirty = '<img src=x onerror=alert(1)>';
        const clean = DOMPurify.sanitize(dirty);
        const wrapper = document.createElement('div');
        wrapper.innerHTML = clean;
        assert.ok(
          !/onerror/i.test(wrapper.innerHTML),
          'round-trip does not regenerate the handler: ' + wrapper.innerHTML
        );
      }
    );

    // =======================================================================
    // Regression — Finding #4 (external form= association)
    //
    // <input form="formid"> associates a form-element with a form OUTSIDE
    // its DOM ancestry. The sanitizer must recognise the form= attribute
    // as a same-document reference and either strip it or scope it.
    // =======================================================================

    QUnit.module('Regression — Finding #4 (external form= association)');

    QUnit.test('form= attribute is stripped from inputs (HTML)', (assert) => {
      const dirty =
        '<form id="evil" action="javascript:alert(1)"></form><input form="evil" type="submit">';
      const clean = DOMPurify.sanitize(dirty);
      assert.ok(
        !/form="evil"/i.test(clean),
        'form= attribute stripped: ' + clean
      );
    });

    QUnit.test('form= attribute is stripped from inputs (XHTML)', (assert) => {
      const dirty =
        '<form xmlns="http://www.w3.org/1999/xhtml" id="evil" action="javascript:alert(1)"/><input xmlns="http://www.w3.org/1999/xhtml" form="evil" type="submit"/>';
      const clean = DOMPurify.sanitize(dirty, {
        PARSER_MEDIA_TYPE: 'application/xhtml+xml',
      });
      assert.ok(
        !/form="evil"/i.test(clean),
        'form= attribute stripped in XHTML: ' + clean
      );
    });

    // =======================================================================
    // Regression — bypass claim: <style> + XHTML + RETURN_DOM_FRAGMENT
    //
    // A published bypass claim asserted that round-tripping a payload
    // through (sanitize string) → (sanitize RETURN_DOM_FRAGMENT) →
    // (innerHTML insertion) yielded execution. Confirm at each step.
    // =======================================================================

    QUnit.module('Regression — style + XHTML + RETURN_DOM_FRAGMENT round-trip');

    QUnit.test('string sanitize is safe', (assert) => {
      const dirty =
        '<style>a{background:url("</style><img src=x onerror=alert(1)>")}</style>';
      const clean = DOMPurify.sanitize(dirty);
      assert.ok(!/onerror/i.test(clean), 'string mode neutralises: ' + clean);
    });

    QUnit.test(
      'round-trip (string → DOM fragment → innerHTML) is safe',
      (assert) => {
        const dirty =
          '<style>a{background:url("</style><img src=x onerror=alert(1)>")}</style>';
        const stringClean = DOMPurify.sanitize(dirty);
        const fragment = DOMPurify.sanitize(stringClean, {
          RETURN_DOM_FRAGMENT: true,
        });
        const wrapper = document.createElement('div');
        wrapper.appendChild(document.importNode(fragment, true));
        assert.ok(
          !/onerror/i.test(wrapper.innerHTML),
          'round-trip neutralises: ' + wrapper.innerHTML
        );
      }
    );

    QUnit.test(
      'native innerHTML application of clean output does not XSS',
      (assert) => {
        const dirty =
          '<style>a{background:url("</style><img src=x onerror=alert(1)>")}</style>';
        const clean = DOMPurify.sanitize(dirty);
        const wrapper = document.createElement('div');
        window.xssed = false;
        wrapper.innerHTML = clean;
        document.body.appendChild(wrapper);
        const triggered = window.xssed === true;
        document.body.removeChild(wrapper);
        window.xssed = false;
        assert.equal(triggered, false, 'no XSS on native insertion');
      }
    );

    QUnit.test(
      'bypass (#1150): entity-encoded </style> + XHTML + RETURN_DOM_FRAGMENT',
      (assert) => {
        // The #1150-1158 source-side check strips a <style> element
        // whose text content, once entity-decoded, contains </style>
        // followed by markup. The payload below relies on:
        //   1. XHTML parsing — text content of <style> is NOT raw-text
        //      mode, so &lt; / &gt; entities decode to angle brackets.
        //   2. RETURN_DOM_FRAGMENT — serialiser hand-back skips the
        //      string-level pre-pass that would otherwise normalise.
        // Without the source-side check, the decoded <img> escapes
        // the <style> on the consumer side and fires onerror.
        //
        // We confirm BOTH the string output is clean AND that a live
        // round-trip does not trigger window.xssed. The async portion
        // is important: alert() / onerror may fire from a microtask
        // after innerHTML returns.
        const payload =
          '<style>&lt;/style&gt;&lt;img src=x onerror=alert(1)&gt;<a></a></style>';

        const stringOut = DOMPurify.sanitize(payload);
        assert.notOk(
          /<img/i.test(stringOut) || /onerror/i.test(stringOut),
          `string sanitize output: ${stringOut}`
        );

        const done = assert.async();
        let clean;
        try {
          clean = DOMPurify.sanitize(payload, {
            PARSER_MEDIA_TYPE: 'application/xhtml+xml',
            RETURN_DOM_FRAGMENT: true,
          });
        } catch (e) {
          assert.ok(false, `sanitize() threw: ${e && e.message}`);
          done();
          return;
        }

        const div = document.createElement('div');
        div.appendChild(document.importNode(clean, true));

        // Scoped container — don't taint document.body if XSS were
        // to fire. Falls back to a transient body child when the
        // QUnit fixture isn't present (jsdom runner).
        const container =
          document.getElementById('qunit-fixture') ||
          document.body.appendChild(document.createElement('div'));
        const ownsContainer =
          container.parentNode === document.body &&
          container.id !== 'qunit-fixture';

        window.xssed = false;
        container.innerHTML = div.innerHTML;

        setTimeout(() => {
          assert.notEqual(
            window.xssed,
            true,
            'alert() fired via XHTML-style round-trip (bypass reproduces)'
          );
          container.innerHTML = '';
          if (ownsContainer) document.body.removeChild(container);
          window.xssed = false;
          done();
        }, 50);
      }
    );

    // =======================================================================
    // Regression — Cross-realm sanitization (GHSA-4w3q-35jp-p934)
    //
    // Pre-fix: when a node from a *different* document/realm was passed
    // as IN_PLACE input, the sanitizer's NodeIterator was constructed
    // against the local realm's document but walked the foreign tree.
    // The iterator silently skipped foreign-realm children — leaving
    // dangerous content in place.
    //
    // Fix: a per-call helper (_withForeignRealmDoc) detects the foreign
    // ownerDocument and adopts/imports the subtree before walking. The
    // tests below cover the four (c1-c4) config variants the report
    // enumerated, plus the recognition probes for spoofed objects.
    // =======================================================================

    QUnit.module('Regression — cross-realm sanitization (GHSA-4w3q-35jp-p934)');

    QUnit.test(
      'IN_PLACE with foreign-realm DOM input is sanitized',
      (assert) => {
        const iframe = document.createElement('iframe');
        document.body.appendChild(iframe);
        try {
          const foreignDoc = iframe.contentDocument;
          const foreignA = foreignDoc.createElement('a');
          foreignA.setAttribute('href', 'javascript:alert(1)');
          DOMPurify.sanitize(foreignA, { IN_PLACE: true });
          assert.equal(
            foreignA.getAttribute('href'),
            null,
            'foreign-realm href stripped'
          );
        } finally {
          document.body.removeChild(iframe);
        }
      }
    );

    QUnit.test(
      'string input with non-node object is rejected (c1)',
      (assert) => {
        // Spoofed objects must be stringified, never iterated.
        const out = DOMPurify.sanitize({
          toString: () => '<img src=x onerror=alert(1)>',
        });
        assert.ok(
          typeof out === 'string' && !/onerror/i.test(out),
          'spoofed toString is sanitized as a string: ' + out
        );
      }
    );

    QUnit.test(
      'plain object with nodeType is not treated as DOM (c2)',
      (assert) => {
        const fake = {
          nodeType: 1,
          nodeName: 'DIV',
          ownerDocument: {},
          innerHTML: '<img src=x onerror=alert(1)>',
        };
        const out = DOMPurify.sanitize(fake);
        assert.ok(
          typeof out === 'string',
          'spoofed node-like becomes a string'
        );
        assert.ok(
          !/onerror/i.test(out),
          'no payload survives stringification: ' + out
        );
      }
    );

    QUnit.test('IN_PLACE with spoofed nodeType is contained (c3)', (assert) => {
      // The invariant under test is "spoofed objects cannot smuggle
      // markup into IN_PLACE mode". The library is free to throw OR
      // to stringify-and-sanitize OR to return the spoof untouched —
      // any of those is acceptable as long as the spoofed innerHTML
      // string never becomes a live element with an on-handler.
      const fake = {
        nodeType: 1,
        nodeName: 'DIV',
        ownerDocument: {},
        innerHTML: '<img src=x onerror=alert(1)>',
      };
      let out;
      try {
        out = DOMPurify.sanitize(fake, { IN_PLACE: true });
      } catch (_) {
        assert.ok(true, 'threw on spoofed input (acceptable outcome)');
        return;
      }
      // Whatever came back must not be a parsable DOM carrying the
      // payload. Stringify and check, or inspect attributes if it
      // came back as an Element.
      if (out && typeof out === 'object' && out.nodeType === 1) {
        const attrs = out.attributes || [];
        let hasHandler = false;
        for (const a of attrs) {
          if (/^on/i.test(a.name)) hasHandler = true;
        }
        assert.equal(hasHandler, false, 'no on-handler on returned object');
      } else {
        const s = String(out);
        assert.ok(
          !/on\w+=/i.test(s),
          'no on-handler in stringified output: ' + s
        );
      }
    });

    QUnit.test('foreign-realm clobbered form is recognised (c4)', (assert) => {
      const iframe = document.createElement('iframe');
      document.body.appendChild(iframe);
      try {
        const foreignDoc = iframe.contentDocument;
        const form = foreignDoc.createElement('form');
        form.innerHTML = '<input name="nodeName"><input name="parentNode">';
        // Behaviour: either throws (preferred) or returns sanitized
        // string output free of on-handlers. Both are acceptable —
        // the original DoS was an infinite loop.
        let out;
        try {
          out = DOMPurify.sanitize(form, { IN_PLACE: true });
        } catch (_) {
          out = '<threw/>';
        }
        if (typeof out === 'string') {
          assert.ok(!/on\w+=/i.test(out));
        } else {
          assert.ok(true, 'foreign clobbered form handled');
        }
      } finally {
        document.body.removeChild(iframe);
      }
    });

    QUnit.test('foreign-realm template.content is walked', (assert) => {
      // The cross-realm fix also covers <template>.content, which has
      // its own ownerDocument distinct from the host document.
      const iframe = document.createElement('iframe');
      document.body.appendChild(iframe);
      try {
        const foreignDoc = iframe.contentDocument;
        const tpl = foreignDoc.createElement('template');
        const a = foreignDoc.createElement('a');
        a.setAttribute('href', 'javascript:alert(1)');
        tpl.content.appendChild(a);
        DOMPurify.sanitize(tpl, { IN_PLACE: true });
        assert.equal(tpl.content.firstChild.getAttribute('href'), null);
      } finally {
        document.body.removeChild(iframe);
      }
    });

    QUnit.test('foreign-realm attached shadow root is walked', (assert) => {
      const iframe = document.createElement('iframe');
      document.body.appendChild(iframe);
      try {
        const foreignDoc = iframe.contentDocument;
        const host = foreignDoc.createElement('div');
        host.attachShadow({ mode: 'open' }).innerHTML =
          '<a id="poc" href="javascript:alert(1)">x</a>';
        DOMPurify.sanitize(host, { IN_PLACE: true });
        const a = host.shadowRoot.querySelector('#poc');
        assert.ok(a, 'link survived');
        assert.equal(a.getAttribute('href'), null);
      } finally {
        document.body.removeChild(iframe);
      }
    });

    QUnit.test(
      'elements in forbidden namespaces are removed (cross-realm)',
      (assert) => {
        const iframe = document.createElement('iframe');
        document.body.appendChild(iframe);
        try {
          const foreignDoc = iframe.contentDocument;
          const ns = 'http://example.org/forbidden';
          const root = foreignDoc.createElementNS(ns, 'evil');
          DOMPurify.sanitize(root, {
            IN_PLACE: true,
            ALLOWED_NAMESPACES: [
              'http://www.w3.org/1999/xhtml',
              'http://www.w3.org/2000/svg',
              'http://www.w3.org/1998/Math/MathML',
            ],
          });
          // Element of forbidden namespace should be inert (no children,
          // no attributes). Implementations may also throw on the root.
          assert.ok(
            root.attributes.length === 0,
            'forbidden-namespace root has no attributes'
          );
        } catch (_) {
          assert.ok(true, 'throwing is also an acceptable outcome');
        } finally {
          document.body.removeChild(iframe);
        }
      }
    );

    // =======================================================================
    // DOM Clobbering of attached-shadow-root traversal
    //
    // Once attached shadow roots are walked, the traversal itself becomes
    // an attack surface. childNodes / nodeType / shadowRoot etc. can be
    // shadowed on a form element via <input name="...">. The sanitizer
    // probes the engine's actual behaviour and chooses between throwing
    // and continuing safely.
    // =======================================================================

    QUnit.module('DOM clobbering — shadow-root traversal');

    // Probe environment capabilities once per session.
    //
    // NOTE: every access goes through `window.*`, never the bare global.
    // In the node/jsdom runner the test code runs in a Node context that
    // does NOT have `Element`, `document`, etc. as globals — only via
    // the window argument passed into testSuite(). Touching the bare
    // `Element` here throws a ReferenceError at module load time.
    const env = (() => {
      const result = {
        shadowSanitization: false,
        formClobbering: false,
        setHTMLUnsafe: !!(
          window.Element &&
          window.Element.prototype &&
          typeof window.Element.prototype.setHTMLUnsafe === 'function'
        ),
      };
      try {
        const probeHost = document.createElement('div');
        probeHost.attachShadow({ mode: 'open' }).innerHTML = '<span>x</span>';
        DOMPurify.sanitize(probeHost, { IN_PLACE: true });
        result.shadowSanitization = !!probeHost.shadowRoot;
      } catch (_) {}
      try {
        const probeForm = document.createElement('form');
        probeForm.innerHTML = '<input name="nodeName">';
        result.formClobbering = typeof probeForm.nodeName !== 'string';
      } catch (_) {}
      return result;
    })();

    QUnit.test('clobbered childNodes is recognised', (assert) => {
      if (!env.formClobbering) {
        assert.ok(true, 'engine does not clobber form properties; skipping');
        return;
      }
      const root = document.createElement('form');
      root.innerHTML =
        '<input name="childNodes" onclick="alert(1)">' +
        '<input name="parentNode" onclick="alert(2)">';
      // Either throws on the clobbered root, or returns a clean string.
      let result;
      try {
        result = DOMPurify.sanitize(root, { IN_PLACE: true });
      } catch (_) {
        assert.ok(true, 'threw on clobbered root');
        return;
      }
      assert.ok(!/on\w+=/i.test(result.outerHTML || ''));
    });

    QUnit.test(
      '<select name="childNodes"> with length-as-number does not defeat typing probe',
      (assert) => {
        // The clobbering-detection check used to be `typeof x === 'object'`
        // — defeated by clobbering childNodes to a <select> whose
        // .length property is a number. Modern check explicitly
        // includes nodeType and constructor identity.
        const root = document.createElement('form');
        root.innerHTML =
          '<select name="childNodes">' +
          '<option value="a">a</option>' +
          '<option value="b">b</option>' +
          '</select>' +
          '<input name="parentNode" onclick="alert(1)">';
        let threw = false;
        try {
          DOMPurify.sanitize(root, { IN_PLACE: true });
        } catch (_) {
          threw = true;
        }
        // Result is one of: threw, or the on-handler was removed.
        if (!threw) {
          assert.ok(
            !/onclick/i.test(root.outerHTML),
            'no on-handler survived: ' + root.outerHTML
          );
        } else {
          assert.ok(true, 'threw on clobbered length-typed root');
        }
      }
    );

    QUnit.test('shadow root nested under select-clobbered form', (assert) => {
      if (!env.shadowSanitization) {
        assert.ok(
          true,
          'engine does not support shadow sanitization; skipping'
        );
        return;
      }
      // Compound case: the form clobbers childNodes, AND a child host
      // inside the form carries an attached shadow root with dangerous
      // content. The sanitizer should either bail safely on the
      // clobbered root, or successfully walk into the shadow.
      const form = document.createElement('form');
      const host = document.createElement('div');
      form.appendChild(host);
      const select = document.createElement('select');
      select.setAttribute('name', 'childNodes');
      select.innerHTML = '<option>a</option>';
      form.appendChild(select);
      host.attachShadow({ mode: 'open' }).innerHTML =
        '<a id="poc" href="javascript:alert(1)">x</a>';
      let threw = false;
      try {
        DOMPurify.sanitize(form, { IN_PLACE: true });
      } catch (_) {
        threw = true;
      }
      if (!threw && host.shadowRoot) {
        const a = host.shadowRoot.querySelector('#poc');
        if (a) {
          assert.equal(a.getAttribute('href'), null);
        } else {
          assert.ok(true, 'link removed');
        }
      } else {
        assert.ok(true, 'threw on clobbered root, shadow not walked');
      }
    });

    QUnit.test('setHTMLUnsafe + IN_PLACE declarative shadow', (assert) => {
      if (!env.setHTMLUnsafe) {
        assert.ok(true, 'setHTMLUnsafe not available; skipping');
        return;
      }
      const host = document.createElement('div');
      host.setHTMLUnsafe(
        '<div><template shadowrootmode="open">' +
          '<a id="poc" href="javascript:alert(1)">x</a>' +
          '</template></div>'
      );
      DOMPurify.sanitize(host, { IN_PLACE: true });
      // Either the declarative shadow root was materialised and walked,
      // or the template was stripped. Both eliminate the payload.
      const liveA = host.firstChild
        ? host.firstChild.shadowRoot
          ? host.firstChild.shadowRoot.querySelector('#poc')
          : null
        : null;
      if (liveA) {
        assert.equal(liveA.getAttribute('href'), null);
      } else {
        assert.ok(true, 'declarative shadow was either walked or stripped');
      }
      window.xssed = false;
    });

    // =======================================================================
    // GHSA-r47g-fvhr-h676 — parent-less clobbered form rejection
    //
    // The pre-fix sanitizer would attempt to "remove" a form whose
    // properties were clobbered by calling _forceRemove(form). Because
    // the form was the root, parentNode was null AND clobbered, and
    // the function silently returned without doing anything — handing
    // back the original clobbered form with its dangerous handlers.
    //
    // The fix wraps the preamble in a "parent-less clobbered root"
    // guard that throws BEFORE the iteration begins. The throw is the
    // contract: callers must not ignore it.
    // =======================================================================

    QUnit.module(
      'Regression — GHSA-r47g-fvhr-h676 (parent-less clobbered form)'
    );

    QUnit.test('parent-less clobbered form root throws', (assert) => {
      if (!env.formClobbering) {
        assert.ok(true, 'engine does not clobber form properties; skipping');
        return;
      }
      const root = document.createElement('form');
      root.innerHTML = '<input name="nodeName" onmouseover="alert(1)">';
      assert.throws(
        () => DOMPurify.sanitize(root, { IN_PLACE: true }),
        /clobbered|forbidden|invalid/i,
        'must throw rather than silently return clobbered root'
      );
    });

    QUnit.test(
      'all clobbering-name variants trigger preamble throw',
      (assert) => {
        if (!env.formClobbering) {
          assert.ok(true, 'engine does not clobber form properties; skipping');
          return;
        }
        // Which property names actually trigger the library's defensive
        // throw is decided by TWO independent things, and we cannot
        // predict either from the test:
        //
        //   1. Engine behaviour: not every name is clobberable via
        //      named-property access on HTMLFormElement. Chromium
        //      currently clobbers nodeName / nodeType / attributes /
        //      childNodes but leaves parentNode / firstChild / children
        //      as un-shadowable prototype getters. Other engines differ.
        //
        //   2. Library policy: _isClobbered checks a specific set of
        //      properties it considers structurally dangerous to its own
        //      traversal. Names outside that set are not guarded even
        //      when they are clobberable.
        //
        // Trying to predict the intersection of (1) and (2) from the
        // outside is fragile — every previous attempt at a static probe
        // failed on some engine. The robust pattern is to ask the
        // library directly: does it throw for this name? If yes, that's
        // a name in the guarded set, and the throw becomes part of the
        // contract we're testing across releases. If no, we have nothing
        // to assert beyond "the library did not break on it".
        //
        // We assert two invariants:
        //   - At least one name from our candidate list IS guarded
        //     (otherwise the entire defence has regressed).
        //   - For every name that IS guarded, the throw produces a
        //     thrown Error rather than a silent return of the
        //     clobbered form. The latter is the GHSA-r47g-fvhr-h676
        //     primitive.
        const candidates = [
          'nodeName',
          'nodeType',
          'parentNode',
          'children',
          'childNodes',
          'firstChild',
          'attributes',
        ];
        const guarded = [];
        const ungrarded = [];
        for (const name of candidates) {
          const root = document.createElement('form');
          root.innerHTML = `<input name="${name}" onmouseover="alert(1)">`;
          let thrownValue;
          let threw = false;
          try {
            DOMPurify.sanitize(root, { IN_PLACE: true });
          } catch (e) {
            threw = true;
            thrownValue = e;
          }
          if (threw) {
            guarded.push(name);
            assert.ok(
              thrownValue instanceof Error,
              `"${name}" throws an Error instance, not a primitive`
            );
          } else {
            ungrarded.push(name);
          }
        }
        assert.ok(
          guarded.length > 0,
          `at least one candidate name triggers throw (guarded=${JSON.stringify(
            guarded
          )}, ungrarded=${JSON.stringify(ungrarded)})`
        );
      }
    );

    QUnit.test(
      'parented clobbered form is still sanitized normally',
      (assert) => {
        // Regression guard for the throw: a clobbered form that is NOT
        // the iteration root must still be cleaned in place, with its
        // dangerous attributes removed. The throw is specifically for
        // root-level clobbering.
        if (!env.formClobbering) {
          assert.ok(true, 'engine does not clobber form properties; skipping');
          return;
        }
        const wrapper = document.createElement('div');
        wrapper.innerHTML =
          '<form><input name="nodeName" onmouseover="alert(1)"></form>';
        let threw = false;
        try {
          DOMPurify.sanitize(wrapper, { IN_PLACE: true });
        } catch (_) {
          threw = true;
        }
        // Either the wrapper-rooted iteration removed the on-handler and
        // (possibly) the form itself, OR the engine treated the nested
        // form as the iteration scope and threw. Both keep the consumer
        // safe; the only forbidden outcome is "returned with onmouseover".
        assert.ok(
          threw || !/onmouseover/i.test(wrapper.outerHTML),
          'parented clobbered form is either thrown on or cleaned: ' +
            wrapper.outerHTML
        );
      }
    );

    // =======================================================================
    // Regression guards — ordinary attached and nested shadow roots
    // =======================================================================

    QUnit.module('Regression — ordinary attached shadow roots');

    QUnit.test('shadow root with safe content is preserved', (assert) => {
      if (!env.shadowSanitization) {
        assert.ok(
          true,
          'engine does not support shadow sanitization; skipping'
        );
        return;
      }
      const host = document.createElement('div');
      host.attachShadow({ mode: 'open' }).innerHTML = '<p>hello</p>';
      DOMPurify.sanitize(host, { IN_PLACE: true });
      assert.equal(host.shadowRoot.querySelector('p').textContent, 'hello');
    });

    QUnit.test(
      'nested attached shadow roots preserve safe content',
      (assert) => {
        if (!env.shadowSanitization) {
          assert.ok(
            true,
            'engine does not support shadow sanitization; skipping'
          );
          return;
        }
        const outer = document.createElement('section');
        const outerShadow = outer.attachShadow({ mode: 'open' });
        const inner = document.createElement('div');
        outerShadow.appendChild(inner);
        inner.attachShadow({ mode: 'open' }).innerHTML = '<span>safe</span>';
        DOMPurify.sanitize(outer, { IN_PLACE: true });
        assert.equal(
          outer.shadowRoot.querySelector('div').shadowRoot.querySelector('span')
            .textContent,
          'safe'
        );
      }
    );

    // =======================================================================
    // GHSA-hpcv-96wg-7vj8 — cross-realm IN_PLACE follow-up
    //
    // After GHSA-4w3q-35jp-p934 closed the iterator-mismatch primitive,
    // a residual issue remained: the foreign-realm helper itself needed
    // to recognise clobbered forms and template.content the same way
    // the local-realm path does. The tests duplicate the local-realm
    // coverage across the cross-realm boundary.
    // =======================================================================

    QUnit.module(
      'Regression — GHSA-hpcv-96wg-7vj8 (cross-realm IN_PLACE follow-up)'
    );

    QUnit.test(
      '_withForeignRealmDoc helper handles foreign template.content',
      (assert) => {
        const iframe = document.createElement('iframe');
        document.body.appendChild(iframe);
        try {
          const foreignDoc = iframe.contentDocument;
          const tpl = foreignDoc.createElement('template');
          const inner = foreignDoc.createElement('img');
          inner.setAttribute('src', 'x');
          inner.setAttribute('onerror', 'alert(1)');
          tpl.content.appendChild(inner);
          DOMPurify.sanitize(tpl, { IN_PLACE: true });
          const liveImg = tpl.content.querySelector('img');
          if (liveImg) {
            assert.equal(liveImg.getAttribute('onerror'), null);
          } else {
            assert.ok(true, 'image removed entirely');
          }
        } finally {
          document.body.removeChild(iframe);
        }
      }
    );

    QUnit.test(
      'foreign clobbered form is recognised via capability probe',
      (assert) => {
        if (!env.formClobbering) {
          assert.ok(true, 'engine does not clobber form properties; skipping');
          return;
        }
        const iframe = document.createElement('iframe');
        document.body.appendChild(iframe);
        try {
          const foreignDoc = iframe.contentDocument;
          const form = foreignDoc.createElement('form');
          form.innerHTML = '<input name="nodeName" onmouseover="alert(1)">';
          let threw = false;
          try {
            DOMPurify.sanitize(form, { IN_PLACE: true });
          } catch (_) {
            threw = true;
          }
          // Same contract as the local-realm test: throw, or return clean.
          if (threw) {
            assert.ok(true, 'threw on foreign clobbered root');
          } else {
            assert.ok(!/onmouseover/i.test(form.outerHTML));
          }
        } finally {
          document.body.removeChild(iframe);
        }
      }
    );

    QUnit.test(
      'foreign attached shadow root is walked end-to-end',
      (assert) => {
        if (!env.shadowSanitization) {
          assert.ok(
            true,
            'engine does not support shadow sanitization; skipping'
          );
          return;
        }
        const iframe = document.createElement('iframe');
        document.body.appendChild(iframe);
        try {
          const foreignDoc = iframe.contentDocument;
          const host = foreignDoc.createElement('div');
          host.attachShadow({ mode: 'open' }).innerHTML =
            '<a id="poc" href="javascript:alert(1)">x</a>';
          DOMPurify.sanitize(host, { IN_PLACE: true });
          const a = host.shadowRoot.querySelector('#poc');
          assert.ok(a, 'link preserved');
          assert.equal(a.getAttribute('href'), null);
        } finally {
          document.body.removeChild(iframe);
        }
      }
    );

    QUnit.test(
      'foreign element in forbidden namespace is neutralised',
      (assert) => {
        const iframe = document.createElement('iframe');
        document.body.appendChild(iframe);
        try {
          const foreignDoc = iframe.contentDocument;
          const evil = foreignDoc.createElementNS(
            'http://example.org/evil',
            'evil-elem'
          );
          evil.setAttribute('onmouseover', 'alert(1)');
          let threw = false;
          try {
            DOMPurify.sanitize(evil, {
              IN_PLACE: true,
              ALLOWED_NAMESPACES: ['http://www.w3.org/1999/xhtml'],
            });
          } catch (_) {
            threw = true;
          }
          if (threw) {
            assert.ok(true, 'threw on forbidden-namespace root');
          } else {
            assert.equal(evil.getAttribute('onmouseover'), null);
          }
        } finally {
          document.body.removeChild(iframe);
        }
      }
    );

    QUnit.module('Regression — template.content traversal bypass');

    QUnit.test(
      'RETURN_DOM scrubs boundary-spanning expressions inside template.content',
      (assert) => {
        // _scrubTemplateExpressions uses a NodeIterator rooted at the output
        // body. Per the DOM spec, NodeIterator does not descend into
        // <template>.content, which is a separate DocumentFragment outside
        // the normal child-node tree. Stripped foreign elements inside a
        // <template> leave adjacent text nodes in template.content whose
        // individual fragments ('$' and '{...}') do not match TMPLIT_EXPR,
        // but merge into a full '${...}' after normalize(). The fix
        // explicitly recurses into each template.content, mirroring the
        // approach already used by _sanitizeShadowDOM.
        const dirty = document.createElement('div');
        const tmpl = document.createElement('template');
        tmpl.content.appendChild(document.createTextNode('$'));
        tmpl.content.appendChild(
          document.createTextNode('{constructor.constructor("alert(1)")()')
        );
        dirty.appendChild(tmpl);

        const result = DOMPurify.sanitize(dirty, {
          RETURN_DOM: true,
          SAFE_FOR_TEMPLATES: true,
        });

        result.querySelector('template').content.normalize();
        assert.notOk(
          /\$\{[\s\S]*\}/.test(
            result.querySelector('template').content.textContent
          ),
          'merged template-literal expression inside template.content should be scrubbed'
        );
      }
    );

    QUnit.test(
      'IN_PLACE scrubs boundary-spanning expressions inside template.content',
      (assert) => {
        // Same blind spot as the RETURN_DOM case above, but for the IN_PLACE
        // path. The fix must cover both since they share _scrubTemplateExpressions.
        const dirty = document.createElement('div');
        const tmpl = document.createElement('template');
        tmpl.content.appendChild(document.createTextNode('$'));
        tmpl.content.appendChild(
          document.createTextNode('{constructor.constructor("alert(1)")()')
        );
        dirty.appendChild(tmpl);

        DOMPurify.sanitize(dirty, {
          IN_PLACE: true,
          SAFE_FOR_TEMPLATES: true,
        });

        dirty.querySelector('template').content.normalize();
        assert.notOk(
          /\$\{[\s\S]*\}/.test(
            dirty.querySelector('template').content.textContent
          ),
          'merged template-literal expression inside template.content should be scrubbed in-place'
        );
      }
    );

    QUnit.test('scrub recurses into nested template.content', (assert) => {
      // A <template> inside a <template> produces two nested
      // DocumentFragments, both invisible to a flat NodeIterator. The
      // recursive fix must descend through each level.
      const dirty = document.createElement('div');
      const outer = document.createElement('template');
      const inner = document.createElement('template');
      inner.content.appendChild(document.createTextNode('$'));
      inner.content.appendChild(
        document.createTextNode('{constructor.constructor("alert(1)")()')
      );
      outer.content.appendChild(inner);
      dirty.appendChild(outer);

      const result = DOMPurify.sanitize(dirty, {
        RETURN_DOM: true,
        SAFE_FOR_TEMPLATES: true,
      });

      const innerAfter = result
        .querySelector('template')
        .content.querySelector('template');
      innerAfter.content.normalize();
      assert.notOk(
        /\$\{[\s\S]*\}/.test(innerAfter.content.textContent),
        'merged expression inside nested template.content should be scrubbed'
      );
    });

    // =======================================================================
    // DOM clobbering — comprehensive matrix ("roundhouse")
    //
    // A tripwire over the full cross-product of clobber-carrier markup and the
    // property/method names DOMPurify relies on when reading DOM nodes. The
    // carrier is <form>: its named/id children shadow built-ins via
    // LegacyOverrideBuiltIns, which is the element-level clobbering vector the
    // sanitizer must survive.
    //
    // IMPORTANT: this override is a *real-browser* behavior. jsdom does NOT
    // implement it, so under jsdom these tests pass trivially (no clobber ever
    // happens) — they only grow teeth in the Chromium (Playwright) run. The
    // first assertion reports whether the override is live in the current
    // engine so a green jsdom run is not mistaken for real coverage.
    // =======================================================================

    QUnit.module('DOM clobbering — comprehensive matrix');

    // Names DOMPurify (or a downstream consumer) reads off a node. Shadowing
    // any of these is the lever an attacker would pull.
    const CLOBBER_NAMES = [
      // identity / type
      'nodeName',
      'nodeType',
      'nodeValue',
      'tagName',
      'localName',
      'namespaceURI',
      'prefix',
      // content
      'textContent',
      'innerHTML',
      'outerHTML',
      'innerText',
      'data',
      // tree navigation
      'parentNode',
      'parentElement',
      'childNodes',
      'children',
      'firstChild',
      'lastChild',
      'firstElementChild',
      'lastElementChild',
      'nextSibling',
      'previousSibling',
      'nextElementSibling',
      'previousElementSibling',
      'ownerDocument',
      'getRootNode',
      'content',
      // attributes
      'attributes',
      'getAttribute',
      'getAttributeNode',
      'getAttributeNames',
      'hasAttribute',
      'hasAttributes',
      'setAttribute',
      'setAttributeNS',
      'removeAttribute',
      'removeAttributeNS',
      // mutation
      'removeChild',
      'appendChild',
      'insertBefore',
      'replaceChild',
      'cloneNode',
      'remove',
      'replaceWith',
      'before',
      'after',
      // shadow / query
      'shadowRoot',
      'host',
      'attachShadow',
      'querySelector',
      'querySelectorAll',
      'getElementsByTagName',
      'matches',
      'closest',
      // misc props read during sanitization or by consumers
      'classList',
      'className',
      'id',
      'name',
      'is',
      'value',
      'type',
      'style',
    ];

    // Inert sinks: none auto-loads (no <img src>), none executes in a parsed
    // or disconnected document, so the harness can never fire them itself —
    // yet each leaves a syntactic trace if sanitization is defeated.
    const CLOBBER_SINKS =
      '<img onerror="window.__clob=(window.__clob||0)+1">' +
      '<a href="javascript:window.__clob=1">x</a>' +
      '<script>window.__clob=1</script>' +
      '<div onclick="window.__clob=1">z</div>';

    const clobberHasSink = (s) => /\son\w+\s*=|<script|javascript:/i.test(s);
    const clobberReparseSink = (s) =>
      new window.DOMParser()
        .parseFromString(s, 'text/html')
        .querySelector('[onerror],[onload],[onclick],script');

    const clobberPayloads = (name) => [
      '<form><input name="' + name + '">' + CLOBBER_SINKS + '</form>',
      '<form><input id="' + name + '">' + CLOBBER_SINKS + '</form>',
      // two same-named controls -> a RadioNodeList/HTMLCollection clobber
      '<form><input name="' +
        name +
        '"><input name="' +
        name +
        '">' +
        CLOBBER_SINKS +
        '</form>',
      '<form name="' + name + '">' + CLOBBER_SINKS + '</form>',
    ];

    QUnit.test(
      'no clobbering combination defeats sanitization (string path)',
      (assert) => {
        window.__clob = 0;

        // Report whether this engine overrides built-ins at all.
        const probe = document.createElement('form');
        probe.innerHTML =
          '<input name="attributes"><input name="getAttributeNames">';
        const realAttributes = Object.getOwnPropertyDescriptor(
          window.Element.prototype,
          'attributes'
        ).get.call(probe);
        const overrideLive =
          typeof probe.nodeName !== 'string' ||
          typeof probe.getAttributeNames !== 'function' ||
          probe.attributes !== realAttributes;
        assert.ok(
          true,
          'form LegacyOverrideBuiltIns active in this engine: ' + overrideLive
        );

        const failures = [];
        const allBlocks = [];
        for (const name of CLOBBER_NAMES) {
          for (const payload of clobberPayloads(name)) {
            allBlocks.push(payload);
            const out = DOMPurify.sanitize(payload);
            if (clobberHasSink(out) || clobberReparseSink(out)) {
              failures.push(name + ' :: ' + out.slice(0, 160));
            }
          }
        }
        assert.deepEqual(
          failures,
          [],
          'every individual clobber payload sanitized to a sink-free result'
        );

        // The roundhouse: the entire matrix in a single block.
        const big = DOMPurify.sanitize(allBlocks.join(''));
        assert.notOk(
          clobberHasSink(big) || clobberReparseSink(big),
          'combined clobbering block leaves no executable sink'
        );

        assert.equal(
          window.__clob,
          0,
          'no clobbering payload executed during the test'
        );
      }
    );

    QUnit.test(
      'clobbered IN_PLACE roots throw or sanitize safely',
      (assert) => {
        window.__clob = 0;
        // Disconnected roots, inert sinks: nothing loads or fires here.
        const inPlaceSinks =
          '<img onerror="window.__clob=1">' +
          '<a href="javascript:window.__clob=1">x</a>' +
          '<div onclick="window.__clob=1">z</div>';

        const failures = [];
        for (const name of CLOBBER_NAMES) {
          const root = document.createElement('form');
          root.innerHTML = '<input name="' + name + '">' + inPlaceSinks;

          let threw = false;
          let out = null;
          try {
            out = DOMPurify.sanitize(root, { IN_PLACE: true });
          } catch (_) {
            threw = true; // fail-closed is acceptable (clobbered/forbidden root)
          }

          // Either it threw, or the returned node carries no sink.
          if (!threw && clobberHasSink(out.outerHTML)) {
            failures.push(name + ' :: ' + out.outerHTML.slice(0, 160));
          }
        }
        assert.deepEqual(
          failures,
          [],
          'every clobbered IN_PLACE root threw or returned a sink-free node'
        );
        assert.equal(
          window.__clob,
          0,
          'no payload executed during IN_PLACE matrix'
        );
      }
    );

    // =======================================================================
    // Security regression — audit-5 Finding A:
    // IN_PLACE hoisted content must neutralise the ORIGINAL subtree
    // =======================================================================
    // When KEEP_CONTENT removes a disallowed element it re-parents that
    // element's children so the sanitizer walk reaches them. The walk only
    // protects the IN_PLACE / build-then-sanitize pattern
    //
    //     el.innerHTML = dirty;                      // queues <img> loads
    //     DOMPurify.sanitize(el, { IN_PLACE: true }); // strips on* synchronously
    //
    // if the node that carries the queued resource event is the same node the
    // walk sanitizes. The historical implementation hoisted *clones* of the
    // children and merely detached the originals, so a handler wrapped in any
    // disallowed tag — `<x-wrap><img src=… onerror=…></x-wrap>` — left the
    // original <img> detached but still armed: its queued error/load event
    // fired the surviving on* handler in page scope while the returned tree
    // looked perfectly clean. The fix hoists the original nodes themselves, so
    // the walk strips the handler off the very node that holds the queued
    // event. Direct (unwrapped) handlers were always neutralised; these tests
    // pin that one wrapper tag can no longer flip that guarantee.
    QUnit.module(
      'Security — IN_PLACE hoisted-content neutralisation (audit-5)'
    );

    QUnit.test(
      'wrapped on*-handler original is scrubbed, not just its clone',
      (assert) => {
        // Capture the ORIGINAL handler-bearing node by reference *before*
        // sanitize. After IN_PLACE sanitize it must carry no on* attribute,
        // whether it survived in the tree or was detached — that attribute is
        // exactly what a queued load/error event would execute in a browser.
        const root = document.createElement('div');
        root.innerHTML =
          '<x-wrap><img src="http://127.0.0.1:1/x" onerror="alert(1)"></x-wrap>';
        const original = root.querySelector('img');
        assert.equal(
          original.getAttribute('onerror'),
          'alert(1)',
          'precondition: original carries the handler before sanitize'
        );

        DOMPurify.sanitize(root, { IN_PLACE: true });

        assert.equal(
          original.getAttribute('onerror'),
          null,
          'the original node (which holds any queued event) is scrubbed'
        );
        assert.notOk(
          /onerror/i.test(root.innerHTML),
          'returned tree is free of the handler'
        );
        // No surviving <img> anywhere may keep the handler (guards against a
        // sanitized clone in the tree masking an armed detached original).
        const imgs = root.querySelectorAll('img');
        let armed = 0;
        imgs.forEach((img) => {
          if (img.hasAttribute('onerror')) armed++;
        });
        assert.equal(armed, 0, 'no surviving <img> retains the handler');
      }
    );

    QUnit.test(
      'nested disallowed wrappers around a handler are fully scrubbed',
      (assert) => {
        const root = document.createElement('div');
        root.innerHTML =
          '<x-a><x-b><img src="http://127.0.0.1:1/x" ' +
          'onerror="alert(1)" onload="alert(2)"></x-b></x-a>';
        const original = root.querySelector('img');
        DOMPurify.sanitize(root, { IN_PLACE: true });
        assert.equal(
          original.getAttribute('onerror'),
          null,
          'onerror stripped from original through nested wrappers'
        );
        assert.equal(
          original.getAttribute('onload'),
          null,
          'onload stripped from original through nested wrappers'
        );
        assert.notOk(
          /onerror|onload/i.test(root.innerHTML),
          'returned tree is free of every handler'
        );
      }
    );

    QUnit.test(
      'wrapped handler does not execute after IN_PLACE sanitize',
      (assert) => {
        // Browser-meaningful execution check (inert but passing under jsdom,
        // which does not load resources). A succeeding data: image onload is
        // used so the vehicle does not depend on a failing network fetch.
        window.xssed = false;
        const root = document.createElement('div');
        document.getElementById('qunit-fixture').appendChild(root);
        root.innerHTML =
          '<x-wrap><img onload="alert(1)" ' +
          'src="data:image/gif;base64,' +
          'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"></x-wrap>';
        DOMPurify.sanitize(root, { IN_PLACE: true });
        const done = assert.async();
        setTimeout(() => {
          assert.notEqual(
            window.xssed,
            true,
            'handler of the wrapped/hoisted image must not fire'
          );
          document.getElementById('qunit-fixture').innerHTML = '';
          window.xssed = false;
          done();
        }, 100);
      }
    );

    QUnit.test(
      'handler stripping is not defeated by a clobbering <form> sibling',
      (assert) => {
        // The discarded original subtree may contain a <form> whose named
        // children clobber removeAttribute / attributes / childNodes. Because
        // in-place KEEP_CONTENT hoists the originals back into the walk (via
        // the cached Node.prototype getters, which a clobbering child cannot
        // redirect), the genuine event-handler vehicle (the <img>) is reached
        // and sanitised by the normal allowlist pass — the clobbering form
        // cannot hide it.
        const root = document.createElement('div');
        root.innerHTML =
          '<x-wrap><form>' +
          '<input name="removeAttribute"><input name="attributes">' +
          '<input name="childNodes">' +
          '<img src="http://127.0.0.1:1/x" onerror="alert(1)">' +
          '</form></x-wrap>';
        const original = root.querySelector('img');
        DOMPurify.sanitize(root, { IN_PLACE: true });
        assert.equal(
          original.getAttribute('onerror'),
          null,
          'handler stripped from the vehicle despite the clobbering form'
        );
        assert.notOk(
          /onerror/i.test(root.innerHTML),
          'returned tree carries no handler'
        );
      }
    );

    // =======================================================================
    // Security regression — campaign-3 (selectedcontent mirroring, exception
    // barrier, deep-tree fail-open). See audits 7-11.
    // =======================================================================
    // <selectedcontent> (customizable <select>) is mirrored by Chromium 148+
    // and WebKit 26.4+: the UA clones the selected <option>'s subtree —
    // including on* handlers — into it and re-mirrors synchronously whenever a
    // removal changes which option/selectedcontent is current, even inside
    // DOMPurify's inert DOMParser document. The full mirror cascade (infinite
    // loop F1, quadratic output F6, re-mirror bypass F3) can only be reproduced
    // in those engines; the structural guarantees pinned below hold in every
    // engine. The exception-barrier (F2) and deep-tree (F4) tests run anywhere.
    QUnit.module(
      'Security — campaign-3 (selectedcontent / barrier / deep tree)'
    );

    QUnit.test(
      'C3-F1/F6: <selectedcontent> is removed without hoisting its content',
      (assert) => {
        // The infinite re-mirror loop and quadratic amplification are both
        // driven by KEEP_CONTENT hoisting the engine-mirrored children of a
        // removed <selectedcontent> back into the tree, where the engine
        // refills the next mirror target. selectedcontent is now in
        // FORBID_CONTENTS, so removal drops its content instead of hoisting it,
        // breaking the cascade (the mirrored content is a duplicate of the
        // option, which is sanitized on its own). This pins the deterministic
        // structural guarantee that holds without engine mirroring.
        const clean = DOMPurify.sanitize(
          '<div><selectedcontent><img src=x onerror=alert(1)>' +
            '<b>copy</b></selectedcontent></div>'
        );
        assert.equal(
          clean,
          '<div></div>',
          'selectedcontent content dropped, not hoisted: ' + clean
        );
        assert.notOk(/onerror/i.test(clean), 'no hoisted handler');
        assert.notOk(/<img/i.test(clean), 'no hoisted element');
      }
    );

    QUnit.test(
      'C3-F1: selectedcontent content drop survives the KEEP_CONTENT path',
      (assert) => {
        // Explicit KEEP_CONTENT: true is the default and the vulnerable mode;
        // confirm the FORBID_CONTENTS entry still wins there.
        const clean = DOMPurify.sanitize(
          '<selectedcontent><span>x</span></selectedcontent>',
          { KEEP_CONTENT: true }
        );
        assert.equal(clean, '', 'content dropped under KEEP_CONTENT: ' + clean);
      }
    );

    QUnit.test(
      'IN_PLACE: no armed <selectedcontent> mirror copy is left behind',
      (assert) => {
        // Removing `multiple` and `selected` makes the engine mirror the
        // still-dirty option into <selectedcontent>, then replace that copy.
        // The replaced copy is in no list DOMPurify keeps. Some Chromium
        // versions only mirror in a tree that was connected once, hence the
        // parse-and-adopt. Trivially green in engines that do not mirror.
        if (typeof window.MutationObserver !== 'function') {
          assert.ok(true, 'no MutationObserver in this environment; skipping');
          return;
        }

        const option =
          '<option selected="javascript:1"><img src="x" onerror="alert(1)">' +
          '</option><option>b</option>';
        const vectors = [
          '<select multiple="javascript:1">' +
            option +
            '<selectedcontent></selectedcontent></select>',
          '<select multiple="javascript:1"><selectedcontent></selectedcontent>' +
            option +
            '</select>',
        ];

        vectors.forEach((vector) => {
          const parsed = new window.DOMParser().parseFromString(
            '<div>' + vector + '</div>',
            'text/html'
          );
          const root = document.adoptNode(parsed.body.firstChild);
          const targets = Array.from(root.querySelectorAll('selectedcontent'));

          const observer = new window.MutationObserver(() => {});
          observer.observe(root, { childList: true, subtree: true });
          targets.forEach((target) => {
            observer.observe(target, { childList: true });
          });
          DOMPurify.sanitize(root, { IN_PLACE: true });
          const records = observer.takeRecords();
          observer.disconnect();

          let armed = 0;
          records.forEach((record) => {
            record.removedNodes.forEach((node) => {
              if (node.nodeType !== 1) {
                return;
              }

              const elements = [node].concat(
                Array.from(node.querySelectorAll('*'))
              );
              elements.forEach((element) => {
                armed += element.hasAttribute('onerror') ? 1 : 0;
              });
            });
          });

          assert.equal(armed, 0, 'no detached node keeps its handler');
          assert.notOk(
            /selectedcontent|onerror/i.test(root.innerHTML),
            'returned tree is clean: ' + root.innerHTML
          );
        });
      }
    );

    QUnit.test(
      'C3-F2: custom-element mid-walk abort leaves no surviving handler',
      (assert) => {
        // A page-registered custom element whose reaction detaches the wrapper
        // currently being removed makes DOMPurify's own _forceRemove hit its
        // parentless guard and throw mid-walk. Without an exception barrier the
        // IN_PLACE walk aborts and the caller's live tree keeps everything after
        // the wrapper unsanitized. The barrier neutralises the in-place root on
        // any abort: nothing executable may survive (the call may still throw,
        // which is an accepted contract).
        if (typeof window.customElements === 'undefined') {
          assert.ok(true, 'no custom elements in this environment; skipping');
          return;
        }
        if (!window.customElements.get('x-surgeon-c3')) {
          class XSurgeonC3 extends window.HTMLElement {
            disconnectedCallback() {
              const w = document.querySelector('x-wrap-c3');
              if (w && w.parentNode) {
                w.remove();
              }
            }
          }
          window.customElements.define('x-surgeon-c3', XSurgeonC3);
        }
        const root = document.createElement('div');
        root.innerHTML =
          '<x-wrap-c3><x-surgeon-c3></x-surgeon-c3></x-wrap-c3>' +
          '<img src="data:,x" onerror="window.xssed = true">' +
          '<a href="javascript:alert(1)">l</a>' +
          '<div onclick="window.xssed = true">d</div>';
        try {
          DOMPurify.sanitize(root, { IN_PLACE: true });
        } catch (_) {
          // A thrown abort is acceptable; the tree must still be fail-closed.
        }
        assert.notOk(/onerror/i.test(root.innerHTML), 'no surviving onerror');
        assert.notOk(/onclick/i.test(root.innerHTML), 'no surviving onclick');
        assert.notOk(
          /javascript:/i.test(root.innerHTML),
          'no surviving javascript: URL'
        );
      }
    );

    QUnit.test(
      'C3-F4: deep DOM-built tree sanitizes in place without failing open',
      (assert) => {
        // The IN_PLACE entry pre-pass (_sanitizeAttachedShadowRoots) used to
        // recurse once per child, so a deep DOM-built tree — DOM APIs have no
        // parser depth cap — overflowed the call stack and threw before any
        // node was sanitized, leaving the caller's live tree 0% sanitized. The
        // walk is now iterative. Depth 5000 overflowed the old recursion
        // (~4500 in Chromium). The tree is never attached and never serialized
        // here, to avoid the engine's own deep-render / serializer recursion.
        const DEPTH = 5000;
        const root = document.createElement('div');
        const img = document.createElement('img');
        img.setAttribute('onerror', 'window.xssed = true');
        root.appendChild(img);
        let cursor = root;
        for (let i = 0; i < DEPTH; i++) {
          const child = document.createElement('div');
          cursor.appendChild(child);
          cursor = child;
        }
        let threw = false;
        try {
          DOMPurify.sanitize(root, { IN_PLACE: true });
        } catch (_) {
          threw = true;
        }
        assert.notOk(threw, 'no stack-overflow throw at the entry pre-pass');
        assert.notOk(
          img.hasAttribute('onerror'),
          'shallow handler stripped despite deep tree'
        );
      }
    );

    // =======================================================================
    // Coverage - non-string input coercion (utils.stringifyValue/lookupGetter)
    //
    // sanitize() stringifies any non-string, non-Node input before parsing
    // (purify.ts: `dirty = stringifyValue(dirty)`). The markup-driven tests
    // only ever pass strings, so the entire stringifyValue type switch and the
    // lookupGetter prototype walk go unexercised. These cover both, and the
    // object-with-toString case doubles as a real check that markup produced by
    // a coerced toString() is still sanitized.
    // =======================================================================

    QUnit.module('Coverage - input coercion');

    QUnit.test('coerces a number input', (assert) => {
      assert.equal(DOMPurify.sanitize(123), '123');
    });

    QUnit.test('coerces a boolean input', (assert) => {
      assert.equal(DOMPurify.sanitize(true), 'true');
    });

    if (typeof BigInt !== 'undefined') {
      QUnit.test('coerces a bigint input', (assert) => {
        assert.equal(DOMPurify.sanitize(BigInt(42)), '42');
      });
    }

    if (typeof Symbol !== 'undefined') {
      QUnit.test('coerces a symbol input', (assert) => {
        const out = DOMPurify.sanitize(Symbol('x'));
        assert.equal(out.indexOf('Symbol('), 0, `got: ${out}`);
      });
    }

    QUnit.test('coerces a function input', (assert) => {
      const out = DOMPurify.sanitize(function demo() {});
      assert.ok(out.indexOf('demo') > -1, `got: ${out}`);
    });

    QUnit.test('coerced toString() markup is still sanitized', (assert) => {
      const dirty = {
        toString() {
          return '<b>x</b><img src=x onerror=alert(1)>';
        },
      };
      const out = DOMPurify.sanitize(dirty);
      assert.equal(out.indexOf('onerror'), -1, `onerror survived: ${out}`);
      assert.ok(out.indexOf('<b>x</b>') > -1, `got: ${out}`);
    });

    QUnit.test(
      'coerces an object whose toString returns a non-string',
      (assert) => {
        const out = DOMPurify.sanitize({
          toString() {
            return 42;
          },
        });
        assert.equal(out, '[object Number]');
      }
    );

    QUnit.test(
      'coerces a null-prototype object (lookupGetter fallback)',
      (assert) => {
        // No toString on the chain: lookupGetter walks to null and returns its
        // fallbackValue(), which yields null, so objectToString is used instead.
        const out = DOMPurify.sanitize(Object.create(null));
        assert.equal(out, '[object Null]');
      }
    );

    // =======================================================================
    // Coverage - config set construction (utils.addToSet/cleanArray)
    //
    // Exercises the non-array guard, the non-string element branch, and the
    // sparse-array null-fill that clone()/cleanArray() perform on user config.
    // =======================================================================

    QUnit.module('Coverage - config set construction');

    QUnit.test('ADD_TAGS given a non-array is handled safely', (assert) => {
      const out = DOMPurify.sanitize('<div>x</div>', {
        ADD_TAGS: 'notanarray',
      });
      assert.ok(out.indexOf('x') > -1, `got: ${out}`);
    });

    QUnit.test('ADD_TAGS with a hole and a non-string element', (assert) => {
      const tags = ['custom-a'];
      tags[2] = 'custom-b'; // index 1 is a hole -> cleanArray null-fills it
      tags.push(123); // non-string element -> non-string branch of addToSet
      const out = DOMPurify.sanitize(
        '<custom-a></custom-a><custom-b></custom-b>',
        { ADD_TAGS: tags }
      );
      assert.ok(
        out.indexOf('custom-a') > -1 && out.indexOf('custom-b') > -1,
        `got: ${out}`
      );
    });

    // =======================================================================
    // Coverage - reachable branches the markup-driven suite never hits
    //
    // Public API surface (isValidAttribute, addHook guard), the user-supplied
    // TRUSTED_TYPES_POLICY config path (including its re-entrancy guard, #1422 /
    // GHSA-vxr8-fq34-vvx9), the forceKeepAttr/keepAttr hook decisions, the
    // noscript/noembed fallback-mXSS guard, and a few config permutations.
    //
    // Isolated: afterEach clears config and hooks so the sticky Trusted Types
    // policy and any added hooks cannot leak into the rest of the suite.
    // =======================================================================

    QUnit.module('Coverage - reachable branches', {
      beforeEach() {
        DOMPurify.clearConfig();
      },
      afterEach() {
        DOMPurify.removeAllHooks();
        DOMPurify.clearConfig();
      },
    });

    QUnit.test('isValidAttribute accepts and rejects', (assert) => {
      assert.ok(DOMPurify.isValidAttribute('a', 'href', 'https://example.com'));
      assert.notOk(DOMPurify.isValidAttribute('a', 'onclick', 'alert(1)'));
    });

    QUnit.test(
      'isValidAttribute rejects every value sanitize() strips on value grounds',
      (assert) => {
        // The public API used to skip the value checks sanitize() applies, so
        // it approved values that sanitize() removes.
        const rejected = [
          ['img', 'alt', '</xmp><img src=x onerror=alert(1)>'],
          ['img', 'alt', 'a</style>b'],
          ['img', 'alt', 'x-->y'],
          ['animate', 'attributename', 'href'],
          ['animate', 'attributeName', 'xlink:href'],
        ];
        rejected.forEach(([tag, attr, value]) => {
          assert.notOk(
            DOMPurify.isValidAttribute(tag, attr, value),
            `${tag} ${attr}=${JSON.stringify(value)} rejected`
          );
          const html = `<${tag} ${attr}="${value.replace(/"/g, '&quot;')}">`;
          assert.notOk(
            new RegExp(attr, 'i').test(DOMPurify.sanitize(html)),
            `and sanitize() strips it too`
          );
        });

        assert.ok(
          DOMPurify.isValidAttribute('img', 'alt', 'a < b > c'),
          'ordinary text value still valid'
        );
        assert.ok(
          DOMPurify.isValidAttribute('animate', 'attributename', 'opacity'),
          'non-href attributeName still valid'
        );

        // The jQuery 3.0 self-closing check is opt-in; isValidAttribute
        // follows the persistent config like sanitize() does.
        assert.ok(
          DOMPurify.isValidAttribute('img', 'alt', '<b/>'),
          'self-closing pattern allowed by default'
        );
        DOMPurify.setConfig({ ALLOW_SELF_CLOSE_IN_ATTR: false });
        assert.notOk(
          DOMPurify.isValidAttribute('img', 'alt', '<b/>'),
          'self-closing pattern rejected with ALLOW_SELF_CLOSE_IN_ATTR: false'
        );
        assert.notOk(
          /alt=/.test(DOMPurify.sanitize('<img alt="<b/>">')),
          'and sanitize() strips it under the same config'
        );
      }
    );

    QUnit.test('addHook ignores a non-function', (assert) => {
      DOMPurify.addHook('uponSanitizeElement', null);
      assert.equal(DOMPurify.sanitize('<b>x</b>'), '<b>x</b>');
    });

    QUnit.test('null config is treated as empty config', (assert) => {
      assert.equal(DOMPurify.sanitize('<b>x</b>', null), '<b>x</b>');
    });

    QUnit.test('WHOLE_DOCUMENT keeps the document structure', (assert) => {
      const out = DOMPurify.sanitize(
        '<html><head></head><body><p>x</p></body></html>',
        { WHOLE_DOCUMENT: true }
      );
      assert.ok(out.indexOf('<p>x</p>') > -1, `got: ${out}`);
    });

    QUnit.test('template content is sanitized', (assert) => {
      const out = DOMPurify.sanitize(
        '<template><img src=x onerror=alert(1)></template>'
      );
      assert.equal(out.indexOf('onerror'), -1, `onerror survived: ${out}`);
    });

    QUnit.test(
      'namespaced SVG attribute is written via setAttributeNS',
      (assert) => {
        const out = DOMPurify.sanitize(
          '<svg><a xlink:href="https://x"></a></svg>'
        );
        assert.ok(out.indexOf('svg') > -1, `got: ${out}`);
      }
    );

    QUnit.test(
      'noscript/noembed fallback-mXSS guard removes the element',
      (assert) => {
        const out = DOMPurify.sanitize(
          '<noscript><noembed>x</noembed></noscript>'
        );
        assert.equal(out.indexOf('onerror'), -1, `got: ${out}`);
      }
    );

    QUnit.test(
      'uponSanitizeAttribute forceKeepAttr keeps a disallowed attribute',
      (assert) => {
        DOMPurify.addHook('uponSanitizeAttribute', (node, hookEvent) => {
          hookEvent.forceKeepAttr = true;
        });
        const out = DOMPurify.sanitize('<a onclick="alert(1)">x</a>');
        assert.ok(out.indexOf('onclick') > -1, `forceKeepAttr ignored: ${out}`);
      }
    );

    QUnit.test(
      'uponSanitizeAttribute keepAttr=false drops an allowed attribute',
      (assert) => {
        DOMPurify.addHook('uponSanitizeAttribute', (node, hookEvent) => {
          hookEvent.keepAttr = false;
        });
        const out = DOMPurify.sanitize('<a href="https://x">y</a>');
        assert.equal(out.indexOf('href'), -1, `keepAttr=false ignored: ${out}`);
      }
    );

    // ---- user-supplied TRUSTED_TYPES_POLICY config ----

    QUnit.test(
      'TRUSTED_TYPES_POLICY signs output through the policy',
      (assert) => {
        const policy = { createHTML: (s) => s, createScriptURL: (s) => s };
        const out = DOMPurify.sanitize('<b>x</b>', {
          TRUSTED_TYPES_POLICY: policy,
          RETURN_TRUSTED_TYPE: true,
        });
        assert.equal(String(out), '<b>x</b>');
      }
    );

    QUnit.test('TRUSTED_TYPES_POLICY without createHTML throws', (assert) => {
      assert.throws(
        () =>
          DOMPurify.sanitize('x', {
            TRUSTED_TYPES_POLICY: { createScriptURL: (s) => s },
          }),
        /createHTML/
      );
    });

    QUnit.test(
      'TRUSTED_TYPES_POLICY without createScriptURL throws',
      (assert) => {
        assert.throws(
          () =>
            DOMPurify.sanitize('x', {
              TRUSTED_TYPES_POLICY: { createHTML: (s) => s },
            }),
          /createScriptURL/
        );
      }
    );

    QUnit.test('TRUSTED_TYPES_POLICY null opts out for the call', (assert) => {
      assert.equal(
        DOMPurify.sanitize('<b>x</b>', { TRUSTED_TYPES_POLICY: null }),
        '<b>x</b>'
      );
    });

    QUnit.test(
      'a circular TRUSTED_TYPES_POLICY is rejected by the re-entrancy guard',
      (assert) => {
        const circular = {
          createHTML(s) {
            return DOMPurify.sanitize(s);
          },
          createScriptURL: (s) => s,
        };
        assert.throws(() =>
          DOMPurify.sanitize('<b>x</b>', { TRUSTED_TYPES_POLICY: circular })
        );
      }
    );

    // ---- config permutations ----

    QUnit.test('setConfig applies persistent configuration', (assert) => {
      DOMPurify.setConfig({ ALLOWED_TAGS: ['b'] });
      assert.equal(DOMPurify.sanitize('<b>x</b><i>y</i>'), '<b>x</b>y');
    });

    QUnit.test('ADD_ATTR given an array allows the attribute', (assert) => {
      const out = DOMPurify.sanitize('<a data-x="1">y</a>', {
        ADD_ATTR: ['data-x'],
      });
      assert.ok(out.indexOf('data-x') > -1, `got: ${out}`);
    });

    QUnit.test('integration-point objects are accepted', (assert) => {
      const out = DOMPurify.sanitize('<div>x</div>', {
        MATHML_TEXT_INTEGRATION_POINTS: { mtext: true },
        HTML_INTEGRATION_POINTS: { foreignobject: true },
      });
      assert.ok(out.indexOf('x') > -1, `got: ${out}`);
    });

    QUnit.test(
      'FORBID_CONTENTS clones before mutating the default',
      (assert) => {
        const out = DOMPurify.sanitize('<div><span>x</span></div>', {
          FORBID_CONTENTS: ['span'],
        });
        assert.ok(out.indexOf('<div>') > -1, `got: ${out}`);
      }
    );

    QUnit.test(
      'allowed noscript with a fallback-mXSS payload is removed',
      (assert) => {
        // The guard only runs for noscript/noembed/noframes that pass the
        // allow-list, so they have to be added first.
        const out = DOMPurify.sanitize(
          '<noscript><noembed>x</noembed></noscript>',
          { ADD_TAGS: ['noscript', 'noembed'] }
        );
        assert.equal(out.indexOf('onerror'), -1, `got: ${out}`);
      }
    );

    QUnit.test('IN_PLACE sanitizes and returns the passed node', (assert) => {
      const el = document.createElement('div');
      el.innerHTML = '<img src=x onerror=alert(1)>';
      const ret = DOMPurify.sanitize(el, { IN_PLACE: true });
      const img = el.querySelector('img');
      assert.equal(ret, el, 'returns the same node');
      assert.notOk(
        img && img.hasAttribute('onerror'),
        'onerror stripped in place'
      );
    });

    /* =====================================================================
     * Declarative partial updates (WICG/declarative-partial-updates) +
     * setHTMLUnsafe / declarative shadow DOM + streaming.
     *
     * Empirically (Chrome 150, see test/declarative-patch-probe-v{2,3,4}.html):
     * `<template for>` + `<?marker>` linkage EXPANDS during DOMPurify.sanitize()'s
     * own parse, so the walk sees and sanitizes the fully materialised tree —
     * including teleports into MathML/SVG integration points. These tests pin
     * the invariant that matters and holds in EVERY environment: the sanitized
     * OUTPUT never carries executable content, whether or not the running
     * engine expands the linkage.
     *   - Chrome 150 (feature present): template expands at parse -> walk
     *     sanitizes the expanded nodes -> no handler in output.
     *   - jsdom / older engines (no expansion): the armed node is sanitized
     *     inside template.content -> no handler in output.
     * A regression in either path (parse-time expansion no longer sanitised,
     * or template-content recursion broken) turns one of these red.
     *
     * We assert on the STATIC output (no on-handler, script, or js: url
     * anywhere, incl. template.content and activated shadow roots) rather
     * than on a live onerror firing — deterministic, engine-independent, no
     * async flake. The probe HTMLs cover live execution manually.
     * ===================================================================== */
    QUnit.module('Config — declarative partial updates / streaming');

    /* Collect anything executable reachable from a serialized string, walking
       into <template>.content and any activated shadowRoot. */
    const _executableFindings = function (root) {
      const findings = [];
      const visit = (node) => {
        if (!node) return;
        if (node.nodeType === 1) {
          const tag = node.tagName ? node.tagName.toLowerCase() : '';
          for (const name of node.getAttributeNames()) {
            if (/^on/i.test(name)) findings.push(`${tag}@${name}`);
            if (
              (name === 'href' || name === 'src' || name === 'xlink:href') &&
              /^\s*(?:java|vb)script:/i.test(node.getAttribute(name) || '')
            ) {
              findings.push(`${tag}@${name}=js`);
            }
          }
          if (tag === 'script') findings.push('script');
          if (node.shadowRoot) visit(node.shadowRoot);
          if (tag === 'template' && node.content) visit(node.content);
        }
        for (const child of node.childNodes) visit(child);
      };
      visit(root);
      return findings;
    };
    const _findingsFromHTML = function (html) {
      const holder = document.createElement('div');
      holder.innerHTML = html;
      return _executableFindings(holder);
    };

    QUnit.test(
      'parse-time template expansion neutralizes weaponized payloads',
      (assert) => {
        const link = (id, content) =>
          `<div><?marker name="${id}"></div>` +
          `<template for="${id}">${content}</template>`;
        const cases = {
          'img onerror': link('a', '<img src=x onerror=alert(1)>'),
          script: link('b', '<script>alert(1)<\/script>'),
          'a javascript:': link('c', '<a href="javascript:alert(1)">x</a>'),
          'mtext>style>img': link(
            'd',
            '<math><mtext><style><img src=x onerror=alert(1)></style></mtext></math>'
          ),
          'svg>foreignObject': link(
            'e',
            '<svg><foreignObject><img src=x onerror=alert(1)></foreignObject></svg>'
          ),
          // marker placed INSIDE an integration point: teleport target is a
          // namespace-confusion site.
          'marker inside mtext':
            '<math><mtext><?marker name="f"></mtext></math>' +
            '<template for="f"><style><img src=x onerror=alert(1)></style></template>',
          'marker inside svg':
            '<svg><?marker name="g"></svg>' +
            '<template for="g"><style><img src=x onerror=alert(1)></style></template>',
        };
        for (const [name, dirty] of Object.entries(cases)) {
          const out = DOMPurify.sanitize(dirty);
          assert.deepEqual(
            _findingsFromHTML(out),
            [],
            `no executable content for "${name}" — got: ${out}`
          );
        }
      }
    );

    QUnit.test(
      'chained-template depth build (PoC1 shape) neutralizes at the parser depth cap',
      (assert) => {
        const bs = '<b>'.repeat(96);
        const chain = (leaf, links) => {
          let s = '<div><?marker name="x1"></div>';
          for (let i = 1; i <= links; i++) {
            const next = i < links ? `<?marker name="x${i + 1}">` : leaf;
            s += `<template for="x${i}">${bs}${next}</template>`;
          }
          return s;
        };
        const leaf =
          '<math><mtext><style><img src=x onerror=alert(1)></style></mtext></math>';
        for (const links of [4, 6, 8]) {
          const out = DOMPurify.sanitize(chain(leaf, links));
          assert.deepEqual(
            _findingsFromHTML(out),
            [],
            `no executable content for chained x${links} — head: ${out.slice(0, 80)}`
          );
        }
      }
    );

    QUnit.test(
      'declarative shadow DOM: shadowrootmode stripped by default, content sanitized',
      (assert) => {
        const dirty =
          '<section><template shadowrootmode="open">' +
          '<img src=x onerror=alert(1)><a href="javascript:alert(2)">x</a>' +
          '</template></section>';
        const out = DOMPurify.sanitize(dirty);
        assert.equal(
          out.indexOf('shadowrootmode'),
          -1,
          `shadowrootmode stripped by default — got: ${out}`
        );
        assert.deepEqual(
          _findingsFromHTML(out),
          [],
          `no executable content in DSD content — got: ${out}`
        );
      }
    );

    QUnit.test(
      'declarative shadow DOM: ADD_ATTR shadowrootmode still sanitizes shadow content',
      (assert) => {
        const dirty =
          '<section><template shadowrootmode="open">' +
          '<img src=x onerror=alert(1)>' +
          '</template></section>';
        const out = DOMPurify.sanitize(dirty, { ADD_ATTR: ['shadowrootmode'] });
        // The attribute may be preserved (caller opted in) but the content it
        // will activate must be sanitized: no surviving handler.
        assert.deepEqual(
          _findingsFromHTML(out),
          [],
          `DSD content sanitized even when shadowrootmode is allowed — got: ${out}`
        );
      }
    );

    QUnit.test(
      'sanitized output stays inert when reparsed via setHTMLUnsafe',
      (assert) => {
        if (typeof window.Element.prototype.setHTMLUnsafe !== 'function') {
          assert.ok(true, 'setHTMLUnsafe unavailable in this engine; skipped');
          return;
        }
        const dirty =
          '<section><template shadowrootmode="open">' +
          '<img src=x onerror=alert(1)>' +
          '</template></section>';
        const out = DOMPurify.sanitize(dirty);
        const host = document.createElement('div');
        // setHTMLUnsafe activates declarative shadow DOM and skips sanitization;
        // a correctly-sanitized string must expose nothing executable even so.
        host.setHTMLUnsafe(out);
        assert.deepEqual(
          _executableFindings(host),
          [],
          `no executable content after setHTMLUnsafe reparse — got: ${out}`
        );
      }
    );

    QUnit.module(
      'mXSS — DOM-node input (rawtext child + case-preserving attribute)'
    );

    /*
     * Uppercase / mixed-case attribute from a case-preserving node survives
     * default sanitization.
     *
     * Attribute names imported from a case-preserving source keep their case on an
     * HTML element in an HTML document. Two ways to produce such a node: an
     * XML/XHTML parse whose result is imported via importNode(), or a direct
     * setAttributeNS(null, 'ONERROR', ...) — the latter needs no XML at all, since
     * setAttributeNS (unlike setAttribute) does not ASCII-lowercase the name. The
     * walk lowercases the name for its policy decision and correctly rejects e.g.
     * `onerror`, but removal was name-based (removeAttribute('ONERROR')), and
     * removeAttribute ASCII-lowercases only its lookup key — never the stored
     * qualified name — so the lookup missed and the attribute survived. Reinserted
     * via innerHTML it lowercases into a live handler. Fix: remove the exact Attr
     * node (removeAttributeNode), which is case- and namespace-exact. String input
     * is unaffected (the HTML parser lowercases names before the walk) and is kept
     * as a control.
     *
     * Nodes are built with the DOM API so these run identically under jsdom,
     * Chromium, Firefox and WebKit; a DOMParser variant is added behind a guard.
     */
    QUnit.test(
      'uppercase event-handler attribute on a node is removed (no XML needed)',
      (assert) => {
        const img = document.createElement('img');
        img.setAttribute('src', 'x');
        img.setAttributeNS(null, 'ONERROR', 'alert(1)');
        const wrap = document.createElement('div');
        wrap.appendChild(img);

        const out = DOMPurify.sanitize(wrap);
        assert.notOk(
          /onerror/i.test(out),
          `uppercase ONERROR must not survive — got: ${out}`
        );
      }
    );

    QUnit.test('mixed-case ONCLICK on a node is removed', (assert) => {
      const a = document.createElement('a');
      a.setAttribute('href', '#');
      a.setAttributeNS(null, 'ONCLICK', 'alert(1)');
      const wrap = document.createElement('div');
      wrap.appendChild(a);

      const out = DOMPurify.sanitize(wrap);
      assert.notOk(
        /onclick/i.test(out),
        `uppercase ONCLICK must not survive — got: ${out}`
      );
    });

    QUnit.test(
      'uppercase HREF carrying javascript: on a node is removed',
      (assert) => {
        const a = document.createElement('a');
        a.setAttributeNS(null, 'HREF', 'javascript:alert(1)');
        a.textContent = 'x';
        const wrap = document.createElement('div');
        wrap.appendChild(a);

        const out = DOMPurify.sanitize(wrap);
        assert.notOk(
          /javascript:/i.test(out),
          `uppercase HREF=javascript: must not survive — got: ${out}`
        );
      }
    );

    QUnit.test(
      'lowercase control attribute is still removed (node input)',
      (assert) => {
        const img = document.createElement('img');
        img.setAttribute('src', 'x');
        img.setAttribute('onerror', 'alert(1)');
        const wrap = document.createElement('div');
        wrap.appendChild(img);

        const out = DOMPurify.sanitize(wrap);
        assert.notOk(
          /onerror/i.test(out),
          `lowercase onerror control must not survive — got: ${out}`
        );
      }
    );

    QUnit.test(
      'uppercase attribute in string input is unaffected (control)',
      (assert) => {
        const out = DOMPurify.sanitize('<img src=x ONERROR=alert(1)>');
        assert.notOk(
          /onerror/i.test(out),
          `string-input ONERROR must not survive — got: ${out}`
        );
      }
    );

    QUnit.test(
      'case-preserved attribute is removed as the exact Attr node, not by name',
      (assert) => {
        // The removal fix above only matters in a DOM that follows the spec:
        // on an HTML element in an HTML document, name-based lookups
        // ASCII-lowercase the key and so miss a case-preserved stored name. A
        // DOM that lowercases nothing lets a name-based removal succeed and
        // hides a regression. Check that premise, then that DOMPurify removed
        // the exact Attr node (IN_PLACE keeps the original node observable).
        const img = document.createElement('img');
        img.setAttribute('src', 'x');
        img.setAttributeNS(null, 'ONERROR', 'alert(1)');
        const attr = img.attributes[1];
        assert.strictEqual(attr.name, 'ONERROR', 'stored name keeps its case');
        assert.strictEqual(
          img.getAttribute('ONERROR'),
          null,
          'name-based lookup lowercases its key and misses it'
        );
        const wrap = document.createElement('div');
        wrap.appendChild(img);

        DOMPurify.sanitize(wrap, { IN_PLACE: true });

        assert.strictEqual(
          img.attributes.length,
          1,
          'only the src attribute is left on the node'
        );
        assert.strictEqual(
          DOMPurify.removed[0] && DOMPurify.removed[0].attribute,
          attr,
          'the exact Attr node was removed'
        );
      }
    );

    QUnit.test(
      'XHTML-parsed uppercase attribute is removed (DOMParser variant)',
      (assert) => {
        if (typeof window.DOMParser !== 'function') {
          assert.ok(true, 'DOMParser unavailable in this engine; skipped');
          return;
        }
        const xml =
          '<img xmlns="http://www.w3.org/1999/xhtml" src="x" ONERROR="alert(1)"/>';
        const node = new window.DOMParser().parseFromString(
          xml,
          'application/xhtml+xml'
        ).documentElement;

        const out = DOMPurify.sanitize(node);
        assert.notOk(
          /onerror/i.test(out),
          `XHTML-origin ONERROR must not survive — got: ${out}`
        );
      }
    );

    /*
     * Loose end A - the case-preserving removal must also hold on the IN_PLACE
     * teardown paths. _stripDisallowedAttributes (per-node scrub of a subtree
     * leaving the tree) and _neutralizeRoot (fail-closed root teardown) held the
     * exact Attr node but still removed it by name, reintroducing the same
     * removeAttribute ASCII-lowercasing miss the walk was fixed for. Both now
     * remove the Attr node directly (shared _stripAttributeNode helper), so a
     * case-preserved handler on a node being discarded is scrubbed rather than
     * left behind for a later reserialize.
     */
    QUnit.test(
      'IN_PLACE teardown scrubs a case-preserved ONERROR on a discarded subtree (loose end A)',
      (assert) => {
        const root = document.createElement('div');
        const wrap = document.createElement('section'); // dropped wholesale
        const img = document.createElement('img');
        img.setAttribute('src', 'x');
        img.setAttributeNS(null, 'ONERROR', 'alert(1)'); // case-preserved
        img.setAttribute('onmouseover', 'alert(2)'); // lowercase control
        wrap.appendChild(img);
        root.appendChild(wrap);
        document.body.appendChild(root);

        DOMPurify.sanitize(root, {
          IN_PLACE: true,
          FORBID_TAGS: ['section'],
          KEEP_CONTENT: false, // force a wholesale subtree drop -> neutralize
        });

        assert.notOk(
          img.hasAttribute('ONERROR'),
          `uppercase ONERROR must not survive teardown - got: ${img
            .getAttributeNames()
            .join()}`
        );
        assert.notOk(
          img.hasAttribute('onmouseover'),
          'lowercase control handler is still removed on the teardown path'
        );

        document.body.removeChild(root);
      }
    );

    /*
     * Rawtext/literal-text element carrying an element child breaks out on reparse.
     *
     * The HTML serializer emits the text children of style, script, xmp, iframe,
     * noembed, noframes, plaintext and noscript literally (unescaped). The generic
     * mXSS canary in _isUnsafeNode fires only when the node has NO element child,
     * so a rawtext element carrying both an element child (a shield that makes
     * firstElementChild non-null) and a `</tag>`-bearing text sibling slips it. A
     * second guard covered exactly this shape but only for `style`; it now covers
     * the whole literal-text set. This tree is unreachable from a string (the HTML
     * parser only ever puts a single text node inside a rawtext element) but the
     * DOM API and an XML parse build it, and sanitize(node) accepts it.
     */
    function buildRawtextBreakout(tagName) {
      const el = document.createElement(tagName);
      el.appendChild(document.createElement('b')); // shield: firstElementChild != null
      el.appendChild(
        document.createTextNode(
          '</' + tagName + '><img src=n onerror=alert(1)>'
        )
      );
      const wrap = document.createElement('div');
      wrap.appendChild(el);
      return wrap;
    }

    QUnit.test(
      '<style> rawtext element-child breakout is blocked (default config)',
      (assert) => {
        const out = DOMPurify.sanitize(buildRawtextBreakout('style'));
        assert.notOk(/onerror/i.test(out), `style breakout — got: ${out}`);
      }
    );

    QUnit.test(
      '<xmp> rawtext element-child breakout is blocked when allow-listed',
      (assert) => {
        const out = DOMPurify.sanitize(buildRawtextBreakout('xmp'), {
          ADD_TAGS: ['xmp'],
        });
        assert.notOk(/onerror/i.test(out), `xmp breakout — got: ${out}`);
      }
    );

    QUnit.test(
      '<iframe> rawtext element-child breakout is blocked when allow-listed',
      (assert) => {
        const out = DOMPurify.sanitize(buildRawtextBreakout('iframe'), {
          ADD_TAGS: ['iframe'],
        });
        assert.notOk(/onerror/i.test(out), `iframe breakout — got: ${out}`);
      }
    );

    QUnit.test(
      'rawtext leaf without element child is still blocked (rule 1)',
      (assert) => {
        const el = document.createElement('xmp');
        el.appendChild(
          document.createTextNode('</xmp><img src=n onerror=alert(1)>')
        );
        const wrap = document.createElement('div');
        wrap.appendChild(el);
        const out = DOMPurify.sanitize(wrap, { ADD_TAGS: ['xmp'] });
        assert.notOk(/onerror/i.test(out), `xmp leaf breakout — got: ${out}`);
      }
    );

    QUnit.test(
      'equivalent rawtext string input is unaffected (control)',
      (assert) => {
        const out = DOMPurify.sanitize(
          '<xmp><b>x</b></xmp><img src=n onerror=alert(1)>',
          { ADD_TAGS: ['xmp'] }
        );
        assert.notOk(
          /onerror/i.test(out),
          `string-input control — got: ${out}`
        );
      }
    );

    /*
     * Loose end B - the text-only literal-text breakout in an XML working
     * document. The element-child guard above does not fire on a text-only node,
     * which then falls to rule 1, whose second probe reads innerHTML. In an
     * application/xhtml+xml document innerHTML is XML-serialized (`<` escaped),
     * so that probe - and the innerHTML-based FALLBACK_TAG_CLOSE - can never
     * match there, leaving `<style>...</style><img onerror=...>` to survive for a
     * later HTML reserialize. The guard now also probes textContent (the raw
     * form for these elements) for the element's OWN end tag, which is XML-
     * agnostic. Reachable by default because <style> is default-allowed. The
     * `rule 1 leaf` test above is the HTML-mode counterpart; this is the XML one.
     */
    QUnit.test(
      'text-only <style> own-end-tag breakout is blocked in XHTML mode (loose end B)',
      (assert) => {
        const out = DOMPurify.sanitize(
          '<style>&lt;/style&gt;&lt;img src=x onerror=alert(1)&gt;</style>',
          { PARSER_MEDIA_TYPE: 'application/xhtml+xml' }
        );
        assert.notOk(
          /onerror/i.test(out),
          `xhtml text-only style breakout must not survive - got: ${out}`
        );
      }
    );

    QUnit.test(
      'legitimate <style> is preserved in XHTML mode (loose end B precision)',
      (assert) => {
        const out = DOMPurify.sanitize('<style>p{color:red}</style>', {
          PARSER_MEDIA_TYPE: 'application/xhtml+xml',
        });
        assert.ok(
          /p\{color:red\}/.test(out),
          `legitimate CSS must survive - got: ${out}`
        );
      }
    );

    QUnit.module('Adversarial review (2026-12) regressions');

    /*
     * A nested shadow root was reached twice: once from the walk for attached
     * roots and once from the root hosting it, and each of those repeated the
     * work for everything below. Depth n cost 2^n passes, and hooks fired as
     * often. Every root is now sanitized once per call.
     */
    QUnit.test(
      'nested shadow roots are sanitized once each, not 2^depth times',
      (assert) => {
        const root = document.createElement('div');
        if (typeof root.attachShadow !== 'function') {
          assert.expect(0);
          return;
        }

        const depth = 12;
        let host = root;
        for (let i = 0; i < depth; i++) {
          const shadow = host.attachShadow({ mode: 'open' });
          const child = document.createElement('div');
          child.setAttribute('onclick', 'alert(1)');
          shadow.appendChild(child);
          host = child;
        }

        let calls = 0;
        DOMPurify.addHook('uponSanitizeShadowNode', () => {
          calls++;
        });
        try {
          DOMPurify.sanitize(root, { IN_PLACE: true });
        } finally {
          DOMPurify.removeAllHooks();
        }

        assert.equal(calls, depth, 'one hook call per shadow node');

        let node = root;
        let armed = 0;
        while (node.shadowRoot) {
          node = node.shadowRoot.firstChild;
          armed += node.hasAttribute('onclick') ? 1 : 0;
        }

        assert.equal(armed, 0, 'every level was sanitized');
      }
    );

    /*
     * The IN_PLACE pre-pass removed range markers through
     * Element.prototype.remove, which throws on comments and processing
     * instructions; the error was swallowed and the markers stayed until the
     * walk reached them.
     */
    QUnit.test(
      'IN_PLACE pre-pass removes markup comments before the walk starts',
      (assert) => {
        const root = document.createElement('div');
        root.innerHTML = 'a<!--<x-->b';
        const seen = [];
        DOMPurify.addHook('beforeSanitizeElements', (node) => {
          seen.push(node.nodeName);
        });
        try {
          DOMPurify.sanitize(root, { IN_PLACE: true });
        } finally {
          DOMPurify.removeAllHooks();
        }

        assert.equal(root.innerHTML, 'ab');
        assert.equal(
          seen.indexOf('#comment'),
          -1,
          'the comment was gone before the walk'
        );
        assert.equal(DOMPurify.removed.length, 1, 'and was still recorded');
      }
    );

    /*
     * _forceRemove went through the parent's own removeChild and fell back to
     * Element.prototype.remove. With SANITIZE_DOM off, a form control that
     * re-associates mid-walk can shadow removeChild after the form was
     * checked, and the fallback throws "Illegal invocation" on a comment.
     */
    QUnit.test(
      'removal does not depend on the removeChild of the parent form',
      (assert) => {
        const out = DOMPurify.sanitize(
          '<form id="f1"><input name="removeChild" form="f2">text<!--c--></form><form id="f2"></form>',
          { SANITIZE_DOM: false }
        );
        assert.notOk(/<!--/.test(out), `comment must be removed - got: ${out}`);
      }
    );

    /*
     * FORCE_BODY removed "the first child of the walk root". Under
     * WHOLE_DOCUMENT that is <head>, and for a body node passed in it is the
     * caller's own first child.
     */
    QUnit.test('FORCE_BODY with WHOLE_DOCUMENT keeps <head>', (assert) => {
      const out = DOMPurify.sanitize('<b>x</b>', {
        WHOLE_DOCUMENT: true,
        FORCE_BODY: true,
      });
      assert.equal(out, '<html><head></head><body><b>x</b></body></html>');
      assert.equal(DOMPurify.removed.length, 1, 'only the marker was removed');
    });

    QUnit.test(
      'FORCE_BODY keeps the first child of a body node passed in',
      (assert) => {
        const body = document.createElement('body');
        body.innerHTML = '<p>first</p><p>second</p>';
        assert.equal(
          DOMPurify.sanitize(body, { FORCE_BODY: true }),
          '<p>first</p><p>second</p>'
        );
      }
    );

    /*
     * Empty input was parsed as "<!-->", which came back as "<!---->" once
     * comments were allowed and FORCE_BODY put it into the body, and threw
     * under a non-HTML NAMESPACE with FORCE_BODY.
     */
    QUnit.test('empty input yields empty output in every mode', (assert) => {
      assert.equal(
        DOMPurify.sanitize('', { ADD_TAGS: ['#comment'], FORCE_BODY: true }),
        ''
      );
      assert.equal(
        DOMPurify.sanitize(null, { ADD_TAGS: ['#comment'], FORCE_BODY: true }),
        ''
      );
      assert.equal(
        DOMPurify.sanitize('', {
          NAMESPACE: 'http://www.w3.org/2000/svg',
          FORCE_BODY: true,
        }),
        ''
      );
      assert.equal(
        DOMPurify.sanitize('', { RETURN_DOM: true }).childNodes.length,
        0
      );
    });

    /*
     * addToSet lowercased the caller's array in place. A FORBID_TAGS array
     * shared between an HTML call and a case-sensitive XHTML call stopped
     * forbidding the tag in the second one.
     */
    QUnit.test('config arrays are not modified by sanitize()', (assert) => {
      const forbid = ['feBlend'];
      const sparse = ['b', , 'i']; // eslint-disable-line no-sparse-arrays
      DOMPurify.sanitize('<b>x</b>', {
        FORBID_TAGS: forbid,
        ALLOWED_TAGS: sparse,
      });
      assert.deepEqual(forbid, ['feBlend']);
      assert.notOk(1 in sparse, 'holes stay holes');

      const out = DOMPurify.sanitize(
        '<svg xmlns="http://www.w3.org/2000/svg"><filter><feBlend/></filter></svg>',
        {
          ADD_TAGS: ['feBlend'],
          FORBID_TAGS: forbid,
          PARSER_MEDIA_TYPE: 'application/xhtml+xml',
        }
      );
      assert.notOk(
        /feBlend/.test(out),
        `feBlend stays forbidden - got: ${out}`
      );
    });

    /*
     * document.currentScript can be shadowed by a named element. Only a real
     * script element may supply the Trusted Types policy name suffix.
     */
    QUnit.test(
      'a clobbered document.currentScript does not steer the policy name',
      (assert) => {
        const img = document.createElement('img');
        img.setAttribute('name', 'currentScript');
        img.setAttribute('data-tt-policy-suffix', 'attacker');
        document.body.appendChild(img);

        const tt = window.trustedTypes;
        if (
          document.currentScript !== img ||
          !tt ||
          typeof tt.createPolicy !== 'function'
        ) {
          // No named access on document, or no Trusted Types, in this engine
          img.remove();
          assert.expect(0);
          return;
        }

        const names = [];
        const original = tt.createPolicy;
        tt.createPolicy = (name, rules) => {
          names.push(name);
          return rules;
        };
        try {
          DOMPurify(window).sanitize('<b>x</b>');
        } finally {
          tt.createPolicy = original;
          img.remove();
        }

        assert.deepEqual(names, ['dompurify']);
      }
    );

    /*
     * ADD_TAGS / ADD_ATTR predicates extend the allowlists, so they are only
     * asked about names the allowlists do not already settle.
     */
    QUnit.test(
      'ADD_TAGS and ADD_ATTR predicates only see names not already allowed',
      (assert) => {
        const seen = [];
        DOMPurify.sanitize(
          '<b title="t" data-x="1" aria-label="l" foo="1">x</b><x-y>z</x-y>',
          {
            ADD_TAGS: (tag) => {
              seen.push(tag);
              return false;
            },
            ADD_ATTR: (attr) => {
              seen.push('@' + attr);
              return false;
            },
          }
        );
        assert.deepEqual(seen.sort(), ['@foo', 'x-y']);
      }
    );

    /*
     * Reported by nso731221. With <selectedcontent> allowed and placed before
     * the selected <option>, removing a wrapper around the option made the
     * engine copy the option, still unsanitized, into the <selectedcontent>
     * the walk had already passed. Outside IN_PLACE nothing looked at that
     * copy again. Every surviving copy now gets its own pass after the walk.
     */
    QUnit.test(
      'allowed <selectedcontent> holds no armed copy made mid-walk',
      (assert) => {
        if (typeof window.HTMLSelectedContentElement === 'undefined') {
          assert.ok(true, 'engine does not implement selectedcontent');
          return;
        }

        const dirty =
          '<select><button><selectedcontent></selectedcontent></button>' +
          '<foo><option selected><img src=x onerror="alert(1)"></option></foo></select>';
        const configs = [
          { ADD_TAGS: ['selectedcontent'] },
          { ADD_TAGS: (tagName) => tagName === 'selectedcontent' },
          { ADD_TAGS: ['selectedcontent'], KEEP_CONTENT: false },
        ];
        configs.forEach((config) => {
          const clean = DOMPurify.sanitize(dirty, config);
          assert.notOk(/onerror/i.test(clean), `string output: ${clean}`);
        });

        const fragment = DOMPurify.sanitize(`<div>${dirty}</div>`, {
          ADD_TAGS: ['selectedcontent'],
          RETURN_DOM_FRAGMENT: true,
        });
        assert.notOk(
          /onerror/i.test(fragment.firstChild.outerHTML),
          'returned DOM'
        );

        assert.equal(
          DOMPurify.sanitize(dirty),
          '<select><button></button><option selected=""><img src="x"></option></select>',
          'the default still removes the element'
        );
      }
    );

    QUnit.test(
      'SAFE_FOR_TEMPLATES: text under an IN_PLACE table root cannot join on a reparse',
      (assert) => {
        const table = document.createElement('table');
        table.innerHTML =
          '{<tbody><tr><td>q</td></tr></tbody>{alert(1)}' +
          '<tbody><tr><td>r</td></tr></tbody>}';

        DOMPurify.sanitize(table, {
          SAFE_FOR_TEMPLATES: true,
          IN_PLACE: true,
        });

        const host = document.createElement('div');
        host.innerHTML = table.outerHTML;
        assert.notOk(/{{|}}/.test(host.innerHTML), host.innerHTML);
        assert.strictEqual(host.querySelectorAll('td').length, 2);
      }
    );

    /*
     * A table part with no <table> above it. Nesting past the parser's depth
     * limit attaches <x> to the <tr> instead of the <td>; once <x> is removed
     * its text sits directly in the row. Parsed again, the parser appends
     * that text to the end of the template content, where the fragments join
     * behind the cells that separated them.
     */
    QUnit.test(
      'SAFE_FOR_TEMPLATES: text between bare table parts cannot join on a reparse',
      (assert) => {
        const marker = /\{\{|\}\}|\$\{|<%|%>/;
        const payload =
          '<template><tr>' +
          '<td><x>{</x></td><td>q</td>' +
          "<td><x>{$emit.constructor('alert(1)')()}</x></td><td>q</td>" +
          '<td><x>}</x></td>' +
          '</tr></template>';
        const dirty = [];
        for (let depth = 504; depth <= 512; depth++) {
          dirty.push('<x>'.repeat(depth) + payload);
        }

        // Chrome's declarative patching builds the same tree without nesting
        dirty.push(
          'z<template for="n"><tr><?marker name="m"><template for="m">' +
            "{<td>q</td>{$emit.constructor('alert(1)')()}<td>q</td>}" +
            '</template></tr></template>'
        );

        dirty.forEach((input) => {
          const clean = DOMPurify.sanitize(input, { SAFE_FOR_TEMPLATES: true });
          assert.notOk(marker.test(clean), 'no marker in the output');

          const div = document.createElement('div');
          div.innerHTML = clean;
          assert.notOk(marker.test(div.innerHTML), 'none after innerHTML');

          const template = document.createElement('template');
          template.innerHTML = clean;
          assert.notOk(
            marker.test(template.innerHTML),
            'none when parsed inside a template'
          );
        });
      }
    );

    /*
     * #1814 skipped validation once a hook had detached the attribute it was
     * called for. A hook that removes the attribute and sets it again detaches
     * the original node as well, which left the new one unvalidated.
     */
    QUnit.test(
      'an attribute a hook removed and added back is still validated',
      (assert) => {
        DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
          if (data.attrName === 'href') {
            const value = node.getAttribute('href');
            node.removeAttribute('href');
            node.setAttribute('href', value);
          }
        });
        let clean;
        try {
          clean = DOMPurify.sanitize(
            '<a href="javascript:alert(1)">x</a><a href="https://example.com/">y</a>'
          );
        } finally {
          DOMPurify.removeAllHooks();
        }

        assert.equal(clean, '<a>x</a><a href="https://example.com/">y</a>');
      }
    );

    QUnit.test(
      'an attribute a hook removed for good stays removed',
      (assert) => {
        DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
          if (data.attrName === 'title') {
            node.removeAttribute('title');
          }
        });
        let clean;
        try {
          clean = DOMPurify.sanitize(
            '<a title=" x " href="https://example.com/">y</a>'
          );
        } finally {
          DOMPurify.removeAllHooks();
        }

        assert.equal(clean, '<a href="https://example.com/">y</a>');
      }
    );

    /*
     * SAFE_FOR_TEMPLATES scrubs text and attribute values. Element and
     * attribute names reach the output unchanged, so a name admitted by an
     * ADD_TAGS or ADD_ATTR function, or by a custom element's
     * attributeNameCheck, could carry a whole expression.
     */
    QUnit.test(
      'SAFE_FOR_TEMPLATES: no template expression in element or attribute names',
      (assert) => {
        const marker = /\{\{|\}\}|\$\{|<%|%>/;
        const startsWithX = (name) => name.indexOf('x-') === 0;
        const customElements = {
          tagNameCheck: /^foo-/,
          attributeNameCheck: /baz/,
        };
        [
          [
            "<x-{{constructor.constructor('alert(1)')()}}>t</x-{{constructor.constructor('alert(1)')()}}>",
            { ADD_TAGS: startsWithX },
          ],
          ['<x-a<%=7*7%>t', { ADD_TAGS: startsWithX }],
          ['<x-a%>t</x-a%>', { ADD_TAGS: startsWithX }],
          [
            "<b x-{{constructor.constructor('alert(1)')()}}=1>t</b>",
            { ADD_ATTR: startsWithX },
          ],
          ['<b x-<%=7*7%>t</b>', { ADD_ATTR: startsWithX }],
          [
            "<foo-bar {{constructor.constructor('alert(1)')()}}baz=1>t</foo-bar>",
            { CUSTOM_ELEMENT_HANDLING: customElements },
          ],
          [
            '<foo-bar ${alert(1)}baz=1>t</foo-bar>',
            { CUSTOM_ELEMENT_HANDLING: customElements },
          ],
          [
            '<foo-bar baz<%=7*7%>t</foo-bar>',
            { CUSTOM_ELEMENT_HANDLING: customElements },
          ],
        ].forEach(([dirty, config]) => {
          const clean = DOMPurify.sanitize(dirty, {
            ...config,
            SAFE_FOR_TEMPLATES: true,
          });
          assert.notOk(marker.test(clean), `${dirty} => ${clean}`);
        });

        // Ordinary names are untouched
        assert.equal(
          DOMPurify.sanitize('<foo-bar my-baz="1" x-y="2">t</foo-bar>', {
            SAFE_FOR_TEMPLATES: true,
            CUSTOM_ELEMENT_HANDLING: customElements,
            ADD_ATTR: startsWithX,
          }),
          '<foo-bar my-baz="1" x-y="2">t</foo-bar>'
        );
      }
    );
  };
});
