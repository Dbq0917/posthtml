'use strict'

/**
 * # API
 *
 * @author Ivan Voischev (@voischev),
 *         Anton Winogradov (@awinogradov),
 *         Alexej Yaroshevich (@zxqfox),
 *         Vasiliy (@Yeti-or)
 *
 * @namespace tree
 */
function Api () {
  this.walk = walk
  this.match = match
}

/**
 * Walks the tree and passes all nodes via a callback
 *
 * @memberof tree
 *
 * @param  {Function} cb  Callback
 * @return {Function}     Callback(node)
 *
 *@example
 * ```js
 * export const walk = (tree) => {
 *   tree.walk((node) => {
 *     let classes = node.attrs && node.attrs.class.split(' ') || []
 *
 *     if (classes.includes(className)) return cb(node)
 *       return node
 *   })
 * }
 * ```
 */
function walk (cb) {
  return traverse(this, cb)
}

/**
 * Matches an expression to search for nodes in the tree
 *
 * @memberof tree
 *
 * @param  {String|RegExp|Object|Array} expression - Matcher(s) to search
 * @param  {Function} cb Callback
 *
 * @return {Function} Callback(node)
 *
 * @example
 * ```js
 * export const match = (tree) => {
 *   // Single matcher
 *   tree.match({ tag: 'custom-tag' }, (node) => {
 *     let tag = node.tag
 *
 *     Object.assign(node, { tag: 'div', attrs: {class: tag} })
 *
 *     return node
 *   })
 *   // Multiple matchers
 *   tree.match([{ tag: 'b' }, { tag: 'strong' }], (node) => {
 *     let style = 'font-weight: bold;'
 *
 *     node.tag = 'span'
 *
 *     node.attrs
 *       ? ( node.attrs.style
 *         ? ( node.attrs.style += style )
 *         : node.attrs.style = style
 *       )
 *       : node.attrs = { style: style }
 *
 *     return node
 *   })
 * }
 * ```
 */
function match (expression, cb) {
  if (Array.isArray(expression)) {
    const matchers = new Array(expression.length)

    for (let i = 0; i < expression.length; i++) {
      matchers[i] = compileMatcher(expression[i])
    }

    return traverse(this, node => {
      for (let i = 0; i < matchers.length; i++) {
        if (matchers[i](node)) return cb(node)
      }

      return node
    })
  }

  const matches = compileMatcher(expression)

  return traverse(this, node => {
    if (matches(node)) return cb(node)

    return node
  })
}

module.exports = Api
module.exports.match = match
module.exports.walk = walk

/** @private */
function traverse (tree, cb) {
  if (Array.isArray(tree)) {
    for (let i = 0; i < tree.length; i++) {
      tree[i] = traverse(cb(tree[i]), cb)
    }
  } else if (
    tree &&
      typeof tree === 'object' &&
      Object.prototype.hasOwnProperty.call(tree, 'content')
  ) traverse(tree.content, cb)

  return tree
}

/** @private */
function compileMatcher (expected) {
  const refs = []

  const addRef = value => {
    refs.push(value)

    return `refs[${refs.length - 1}]`
  }

  const literal = value => {
    const type = typeof value

    if (type === 'string') return JSON.stringify(value)
    if (type === 'number') return String(value)
    if (type === 'boolean') return value ? 'true' : 'false'
    if (value === null) return 'null'
    if (value === undefined) return 'void 0'
    if (type === 'bigint') return `${value.toString()}n`

    return addRef(value)
  }

  // Builds a boolean expression with the same rules as the former recursive
  // compare: RegExps only test strings, booleans are presence checks and
  // array values use the every/some inclusion semantics. The expression
  // shape is folded into the generated predicate once per `match` call, so
  // it is not re-decomposed for every traversed node.
  const generate = (matcher, actual) => {
    if (matcher instanceof RegExp) {
      const pattern = addRef(matcher)

      return `(typeof ${actual} === 'object' ? false : typeof ${actual} === 'string' ? ${pattern}.test(${actual}) : false)`
    }

    if (matcher === null || typeof matcher !== 'object') {
      const type = typeof matcher

      if (type === 'string' || type === 'number' || type === 'boolean' || matcher === null || type === 'bigint') {
        return `(typeof ${actual} === ${JSON.stringify(type)} && ${literal(matcher)} === ${actual})`
      }

      if (matcher === undefined) return `(typeof ${actual} === 'undefined')`

      return `(typeof ${actual} === ${JSON.stringify(type)} && ${addRef(matcher)} === ${actual})`
    }

    if (Array.isArray(matcher)) {
      const children = matcher.map(child => compileMatcher(child))

      return `(typeof ${actual} === 'object' && ${actual} !== null && arrayAll(${actual}, ${addRef(children)}))`
    }

    const keyChecks = Object.keys(matcher).map(key => {
      const expectedValue = matcher[key]
      const keyLiteral = JSON.stringify(key)
      const actualValue = `(${actual}[${keyLiteral}])`

      if (expectedValue !== null && typeof expectedValue === 'object') {
        return `(${actualValue} !== null && ${generate(expectedValue, actualValue)})`
      }

      if (typeof expectedValue === 'boolean') {
        return `(${literal(expectedValue)} !== (${actualValue} == null))`
      }

      return `(${actualValue} === ${literal(expectedValue)})`
    })

    return `((typeof ${actual} === 'object' && ${actual} !== null)` +
      (keyChecks.length ? ` && ${keyChecks.join(' && ')}` : '') + ')'
  }

  const expression = generate(expected, 'actual')

  const factory = new Function(
    'arrayAll',
    'refs',
    '"use strict";\nreturn function matcher(actual) {\n  return ' + expression + ';\n}'
  )

  return factory(arrayAll, refs)
}

/**
 * Runs the every/some inclusion rule used for array matcher values: each
 * compiled child of the expected array must match some entry of the actual
 * array-like value, in traversal order.
 *
 * @private
 * @param  {Array|Object} target    Actual array-like value
 * @param  {Array<Function>} predicates Compiled child matchers
 * @return {Boolean}
 */
function arrayAll (target, predicates) {
  for (let i = 0; i < predicates.length; i++) {
    const targetLength = target.length
    let found = false

    for (let index = 0; index < targetLength; index++) {
      if (
        Object.prototype.hasOwnProperty.call(target, index) &&
        predicates[i](target[index])
      ) {
        found = true
        break
      }
    }

    if (!found) return false
  }

  return true
}
