const { describe, it } = require('mocha')
const { expect } = require('chai')

const posthtml = require('../lib')
const { match } = require('../lib/api')

function runMatch (tree, expression, cb) {
  const calls = []

  match.call(tree, expression, node => {
    calls.push(node)

    return cb ? cb(node) : node
  })

  return calls
}

describe('match compiled selector layer', () => {
  it('keeps depth-first hit order and fires the callback once per hit', () => {
    const tree = [
      {
        tag: 'div',
        attrs: { class: 'a' },
        content: [
          { tag: 'span', attrs: { class: 'b' }, content: ['hello'] },
          'plain'
        ]
      },
      { tag: 'div', attrs: { class: 'c' } }
    ]
    const events = []
    let count = 0

    match.call(tree, [{ tag: 'div' }, { tag: 'span' }, 'hello'], node => {
      count++
      events.push(typeof node === 'string' ? node : node.tag)

      return node
    })

    expect(events).to.eql(['div', 'span', 'hello', 'div'])
    expect(count).to.equal(4)
  })

  it('fires the callback only once when several array selectors match', () => {
    const calls = runMatch([{ tag: 'a' }], [{ tag: 'a' }, { tag: 'a' }], node => node)

    expect(calls).to.have.length(1)
    expect(calls[0].tag).to.equal('a')
  })

  it('recompiles a mutated selector object on the next run', () => {
    const tree = [
      { tag: 'a', attrs: { href: '/a' } },
      { tag: 'a', attrs: { href: '/b' } }
    ]
    const selector = { tag: 'a', attrs: { href: '/a' } }
    const hrefs = () => runMatch(tree, selector, node => node).map(node => node.attrs.href)

    expect(hrefs()).to.eql(['/a'])

    selector.attrs.href = '/b'
    expect(hrefs()).to.eql(['/b'])

    selector.tag = 'span'
    expect(hrefs()).to.eql([])
  })

  it('preserves boolean presence checks for empty, zero and false values', () => {
    const tree = [
      { tag: 'input', attrs: { disabled: '' } },
      { tag: 'input', attrs: { disabled: 0 } },
      { tag: 'input', attrs: { disabled: false } },
      { tag: 'input', attrs: {} },
      { tag: 'input' },
      { tag: 'input', attrs: { disabled: null } }
    ]

    const present = runMatch(tree, { attrs: { disabled: true } }, node => node)
      .map(node => JSON.stringify(node.attrs))
    expect(present).to.eql(['{"disabled":""}', '{"disabled":0}', '{"disabled":false}'])

    const absent = runMatch(tree, { attrs: { disabled: false } }, node => node)
      .map(node => JSON.stringify(node.attrs))
    expect(absent).to.eql(['{}', '{"disabled":null}'])
  })

  it('keeps RegExp matching string-only values and shared lastIndex state', () => {
    const numericHref = runMatch(
      [
        { tag: 'a', attrs: { href: 123 } },
        { tag: 'a', attrs: { href: '/x' } }
      ],
      { attrs: { href: /^\/x/ } },
      node => node
    )
    expect(numericHref).to.have.length(1)
    expect(numericHref[0].attrs.href).to.equal('/x')

    const withObjectEntryFirst = runMatch(
      [{ tag: 'li', content: [{ tag: 'b' }, '热点 1'] }],
      { content: [/^热点/] },
      node => node
    )
    expect(withObjectEntryFirst).to.have.length(1)
    expect(withObjectEntryFirst[0].tag).to.equal('li')

    const globalRegexHits = runMatch(['a', 'a', 'a'], /a/g, node => node)
    expect(globalRegexHits).to.eql(['a', 'a'])
  })

  it('preserves the every/some array inclusion semantics', () => {
    const included = runMatch(
      [{ content: ['Other', 'Text'] }],
      { content: ['Text'] },
      node => node
    )
    expect(included).to.have.length(1)

    const missingOne = runMatch(
      [{ content: ['Other'] }],
      { content: ['Text'] },
      node => node
    )
    expect(missingOne).to.have.length(0)

    const arrayAttribute = runMatch(
      [{ attrs: { class: ['b', 'a', 'c'] } }],
      { attrs: { class: ['a', 'b'] } },
      node => node
    )
    expect(arrayAttribute).to.have.length(1)

    const arrayAttributeMissing = runMatch(
      [{ attrs: { class: ['a'] } }],
      { attrs: { class: ['a', 'b'] } },
      node => node
    )
    expect(arrayAttributeMissing).to.have.length(0)

    const stringAttributeKeepsTypeGate = runMatch(
      [{ attrs: { class: 'a' } }],
      { attrs: { class: [/a/] } },
      node => node
    )
    expect(stringAttributeKeepsTypeGate).to.have.length(0)

    const sparseContent = ['a']
    sparseContent[2] = 'c'
    const sparseHits = runMatch(
      [{ content: sparseContent }],
      { content: ['a', 'c'] },
      node => node
    )
    expect(sparseHits).to.have.length(1)
  })

  it('handles empty objects and primitive, null, undefined, bigint and identity leaves', () => {
    expect(runMatch([{ tag: 'a' }, 'text'], {}, node => node)).to.have.length(1)

    expect(runMatch([{ count: 3 }, { count: '3' }], { count: 3 }, node => node))
      .to.have.length(1)

    expect(runMatch([{ tag: null }, { tag: 'x' }], { tag: null }, node => node))
      .to.have.length(1)

    const tagless = runMatch([{}, { tag: undefined }, { tag: null }], { tag: undefined }, node => node)
    expect(tagless).to.have.length(2)

    expect(runMatch([{ big: 10n }], { big: 10n }, node => node)).to.have.length(1)

    const symbol = Symbol('matcher')
    expect(runMatch([{ k: symbol }], { k: symbol }, node => node)).to.have.length(1)
    const topLevelSymbol = runMatch([symbol], symbol, node => node)
    expect(topLevelSymbol).to.eql([symbol])

    const fn = function marker () {}
    expect(runMatch([{ fn }], { fn }, node => node)).to.have.length(1)

    expect(runMatch([null], null, node => node)).to.eql([null])

    const sparseTopArray = runMatch([{ tag: 'a' }], [undefined, { tag: 'a' }], node => node)
    expect(sparseTopArray).to.have.length(1)
  })

  it('works through the public PostHTML pipeline with exact output', () => {
    const result = posthtml()
      .use(tree => {
        tree.match({ tag: 'div' }, node => {
          node.attrs.class = 'b'

          return node
        })
        tree.match([{ tag: 'span' }], node => {
          node.tag = 'p'

          return node
        })
      })
      .process('<div class="a"><span>x</span></div>', { sync: true })

    expect(result.html).to.equal('<div class="b"><p>x</p></div>')
  })
})
