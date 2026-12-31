import { COMMENT_MARKUP_PROBE } from './regexp.js';
import {
  NODE_TYPE,
  arrayForEach,
  arrayPush,
  arraySlice,
  mapCreate,
  mapGet,
  mapSet,
  objectHasOwnProperty,
  regExpTest,
  setAdd,
  setCreate,
  setDelete,
  setHas,
  typeErrorCreate,
} from './utils.js';
import type { RemovedAttribute, RemovedElement } from './types';

type Getter = (thisArg: any, ...args: any[]) => any;

/**
 * What the in-place machinery needs from the DOMPurify instance it serves.
 * The DOM accessors are the instance's cached, clobber-safe ones. The
 * functions below them read state that changes with every sanitize() call,
 * or reach back into the walk.
 */
export interface InPlaceEnvironment {
  getAttributes: Getter;
  getAttributeNode: (element: Element, name: string) => Attr | null;
  getChildNodes: Getter;
  getLastChild: Getter;
  getPreviousSibling: Getter;
  getParentNode: Getter;
  getShadowRoot: Getter;
  removeChild: Getter;
  MutationObserver: typeof MutationObserver | undefined;
  readNodeType: (node: Node) => number;
  readNodeName: (node: Node) => string;
  isDocumentFragment: (value: unknown) => boolean;
  stripAttributeNode: (element: Element, attribute: Attr, name: string) => void;
  isPatchLinkageAttribute: (lcName: string, lcTag: string) => boolean;
  /* Per-call state */
  transformCase: (name: string) => string;
  isAllowedAttribute: (name: string) => boolean;
  isSafeForXml: () => boolean;
  getRemoved: () => Array<RemovedElement | RemovedAttribute>;
  /* The walk */
  createNodeIterator: (root: Node) => NodeIterator;
  sanitizeNode: (node: Node, root: Node) => void;
  runShadowNodeHooks: (node: Node) => void;
}

/* Visit tracking of one in-place call, see saveTracking() */
export interface InPlaceTracking {
  visitedNodes: Set<unknown> | null;
  returnCounts: Map<unknown, number> | null;
}

/**
 * Everything IN_PLACE needs beyond the normal walk: the caller's tree is
 * live, so nodes that leave it have to be disarmed, nodes the walk missed
 * have to be caught up on, and a tree that cannot be returned has to be
 * emptied.
 *
 * @param env the owning instance's accessors and callbacks
 * @returns the in-place helpers
 */
export function createInPlaceSanitizer(env: InPlaceEnvironment) {
  const {
    getAttributes,
    getAttributeNode,
    getChildNodes,
    getLastChild,
    getPreviousSibling,
    getParentNode,
    getShadowRoot,
    removeChild,
    MutationObserver,
    readNodeType,
    readNodeName,
    isDocumentFragment,
    stripAttributeNode,
    isPatchLinkageAttribute,
    transformCase,
    isAllowedAttribute,
    isSafeForXml,
    getRemoved,
    createNodeIterator,
    sanitizeNode,
    runShadowNodeHooks,
  } = env;

  /* Nodes processed during the current in-place call, null outside one */
  let visitedNodes: Set<unknown> | null = null;

  /* Nodes the in-place walk saw leave the tree, with how often each one came
     back. A hook or custom element that keeps putting a removed node back
     would otherwise keep the walk running. */
  let returnCounts: Map<unknown, number> | null = null;

  /* A call nested in an in-place one keeps writing to the outer call's
     tracking unless it is in-place itself, so the three steps are separate:
     save on entry, start once the root is accepted, restore on exit. */
  const saveTracking = function (): InPlaceTracking {
    return { visitedNodes, returnCounts };
  };

  const startTracking = function (): void {
    visitedNodes = setCreate();
    returnCounts = mapCreate();
  };

  const restoreTracking = function (saved: InPlaceTracking): void {
    visitedNodes = saved.visitedNodes;
    returnCounts = saved.returnCounts;
  };

  /**
   * Iterative depth-first walk, so deep trees cannot overflow the call stack,
   * reading through the cached getters, so clobbering cannot hide children.
   * When `visit` returns false, the node's children are skipped. With
   * `intoShadow`, open shadow roots are walked after their host's children.
   *
   * @param root where to start
   * @param visit called for every node
   * @param intoShadow whether to enter open shadow roots
   */
  const walkTree = function (
    root: Node,
    visit: (node: Node) => boolean | void,
    intoShadow = false
  ): void {
    const stack: Node[] = [root];

    while (stack.length > 0) {
      const node = stack.pop();
      if (visit(node) === false) {
        continue;
      }

      if (intoShadow && readNodeType(node) === NODE_TYPE.element) {
        const shadowRoot = getShadowRoot(node);
        if (isDocumentFragment(shadowRoot)) {
          stack.push(shadowRoot);
        }
      }

      /* Over the sibling links, last child first: no childNodes list is
         built, which is the slow part of a walk on jsdom */
      let child = getLastChild(node);
      while (child) {
        stack.push(child);
        child = getPreviousSibling(child);
      }
    }
  };

  /**
   * Removes an element's attributes without book-keeping. Used to neutralize
   * nodes discarded from an in-place tree.
   *
   * @param element the element to strip
   * @param keepAllowed whether attributes on the allowlist stay
   */
  const stripAttributes = function (
    element: Element,
    keepAllowed: boolean
  ): void {
    const attributes = getAttributes(element);
    if (!attributes) {
      return;
    }

    for (let i = attributes.length - 1; i >= 0; --i) {
      const attribute = attributes[i];
      const name = attribute && attribute.name;
      if (
        typeof name === 'string' &&
        !(keepAllowed && isAllowedAttribute(name))
      ) {
        stripAttributeNode(element, attribute, name);
      }
    }
  };

  /**
   * Strips disallowed attributes from every element of a discarded subtree,
   * so a handler that is already queued (a loading image) cannot fire.
   *
   * @param root the root of a removed subtree
   */
  const neutralizeSubtree = function (root: Node): void {
    walkTree(root, (node) => {
      if (readNodeType(node) === NODE_TYPE.element) {
        stripAttributes(node as Element, true);
      }
    });
  };

  /**
   * Removes all children of a node, text and comments included.
   *
   * @param parent the node to empty
   */
  const removeChildren = function (parent: Node): void {
    const childNodes = getChildNodes(parent);
    if (childNodes) {
      arrayForEach(arraySlice(childNodes), (child: Node) => {
        try {
          removeChild(parent, child);
        } catch (_) {
          /* Best effort */
        }
      });
    }
  };

  /**
   * Fail-closed teardown of an in-place root: strip every disallowed attribute
   * in the subtree first, so nothing armed is left behind, then remove all
   * children, the root's own attributes and the content of its shadow root.
   *
   * @param root the in-place root to empty
   */
  const neutralizeRoot = function (root: Node): void {
    // Open shadow roots included
    walkTree(
      root,
      (node) => {
        if (readNodeType(node) === NODE_TYPE.element) {
          stripAttributes(node as Element, true);
        }
      },
      true
    );

    removeChildren(root);

    // Only elements have attributes; the root may be a rejected fragment
    if (readNodeType(root) === NODE_TYPE.element) {
      stripAttributes(root as Element, false);

      // The root's own shadow root stays attached to it, so it is emptied too
      const shadowRoot = getShadowRoot(root);
      if (isDocumentFragment(shadowRoot)) {
        removeChildren(shadowRoot);
      }
    }
  };

  /**
   * All nodes under `root`, root first, including open shadow roots. Template
   * content is not entered, it is inert.
   *
   * @param root the in-place root
   * @return the nodes
   */
  const collectLiveNodes = function (root: Node): Node[] {
    const nodes: Node[] = [];
    walkTree(
      root,
      (node) => {
        nodes.push(node);
      },
      true
    );
    return nodes;
  };

  /**
   * Watches every <selectedcontent> under the in-place root. The engine
   * re-mirrors the selected <option> into it whenever the walk changes the
   * selection, and drops the previous copy armed and otherwise out of reach.
   *
   * @param before the root's nodes, collected before the walk
   * @return the observer, or null if there is nothing to watch
   */
  const observeMirrorTargets = function (
    before: Node[]
  ): MutationObserver | null {
    let observer: MutationObserver | null = null;
    if (!MutationObserver) {
      return observer;
    }

    arrayForEach(before, (node: Node) => {
      if (
        readNodeType(node) === NODE_TYPE.element &&
        transformCase(readNodeName(node)) === 'selectedcontent'
      ) {
        observer = observer || new MutationObserver(() => undefined);
        observer.observe(node, { childList: true });
      }
    });

    return observer;
  };

  /**
   * Neutralizes every mirror copy that entered or left a watched
   * <selectedcontent>, wherever it is now.
   *
   * @param observer the observer from observeMirrorTargets
   */
  const neutralizeMirrorCopies = function (observer: MutationObserver): void {
    arrayForEach(observer.takeRecords(), (record: MutationRecord) => {
      arrayForEach(record.addedNodes, neutralizeSubtree);
      arrayForEach(record.removedNodes, neutralizeSubtree);
    });
    observer.disconnect();
  };

  /**
   * Strips disallowed attributes from every element that was under the
   * in-place root when the call started and no longer is, whatever removed
   * or moved it.
   *
   * @param root the in-place root
   * @param before the root's nodes, collected before the walk
   */
  const neutralizeEscapedElements = function (
    root: Node,
    before: Node[]
  ): void {
    const reachable = setCreate();
    arrayForEach(collectLiveNodes(root), (node: Node) => {
      if (readNodeType(node) === NODE_TYPE.element) {
        setAdd(reachable, node);
      }
    });
    arrayForEach(before, (node: Node) => {
      if (
        readNodeType(node) === NODE_TYPE.element &&
        !setHas(reachable, node)
      ) {
        stripAttributes(node as Element, true);
      }
    });
  };

  /**
   * Neutralizes everything that left the in-place tree during the call: what
   * DOMPurify removed, and what hooks or custom elements removed or moved out.
   *
   * @param root the in-place root
   * @param before the root's nodes, collected before the walk
   * @return true if the root itself was removed
   */
  const neutralizeDiscarded = function (root: Node, before: Node[]): boolean {
    let rootRemoved = false;
    arrayForEach(getRemoved(), (entry) => {
      /* Attribute records have no element of their own */
      if (objectHasOwnProperty(entry, 'element')) {
        const { element } = entry as RemovedElement;
        rootRemoved = rootRemoved || element === root;
        neutralizeSubtree(element);
      }
    });
    neutralizeEscapedElements(root, before);
    return rootRemoved;
  };

  /**
   * Fail-closed teardown of an in-place tree that cannot be returned: empties
   * the root and neutralizes everything that was under it, open shadow roots
   * included.
   *
   * @param root the in-place root
   * @param before the root's nodes, collected before the walk
   */
  const failClosed = function (root: Node, before: Node[]): void {
    neutralizeRoot(root);
    neutralizeDiscarded(root, before);
  };

  const MAX_UNVISITED_ROUNDS = 8;
  const TREE_KEPT_CHANGING =
    'the tree kept changing during in-place sanitization; ' +
    'refusing to return it';

  /**
   * Records that _sanitizeElements processed `node`. No-op outside IN_PLACE.
   * Fails closed when a node that left the tree comes back too often.
   *
   * @param node the node being processed
   */
  const markVisited = function (node: Node): void {
    if (!visitedNodes) {
      return;
    }

    setAdd(visitedNodes, node);

    const returns = mapGet(returnCounts, node);
    if (returns === undefined) {
      return;
    }

    if (returns >= MAX_UNVISITED_ROUNDS) {
      throw typeErrorCreate(TREE_KEPT_CHANGING);
    }

    mapSet(returnCounts, node, returns + 1);
  };

  /**
   * Forgets that `node` was processed: it was removed or detached. If a hook
   * or custom element puts it back, sanitizeUnvisitedNodes handles it again.
   *
   * @param node the node that left the tree
   */
  const unmarkVisited = function (node: Node): void {
    if (!visitedNodes) {
      return;
    }

    setDelete(visitedNodes, node);

    if (mapGet(returnCounts, node) === undefined) {
      mapSet(returnCounts, node, 0);
    }
  };

  /**
   * One sanitizeUnvisitedNodes pass over the root or an open shadow root.
   *
   * @param container the root or an open shadow root
   * @param inShadow whether container is a shadow root
   * @param root the in-place root
   * @param original the root's nodes collected before the walk, as a set
   */
  const sanitizeUnvisitedIn = function (
    container: Node,
    inShadow: boolean,
    root: Node,
    original: Set<unknown>
  ): void {
    const iterator = createNodeIterator(container);
    let node: Node | null;
    while ((node = iterator.nextNode())) {
      if (!setHas(original, node) || setHas(visitedNodes, node)) {
        continue;
      }

      if (inShadow) {
        runShadowNodeHooks(node);
      }

      sanitizeNode(node, root);
    }
  };

  /**
   * The walk only moves forward, so a node moved to a position it already
   * passed is never visited. Give every original node that is still in the
   * tree but unvisited the normal treatment, hooks included. Nodes created
   * during the call are left alone. Fails closed if the tree keeps changing.
   *
   * @param root the in-place root
   * @param before the root's nodes, collected before the walk
   */
  const sanitizeUnvisitedNodes = function (root: Node, before: Node[]): void {
    const visited = visitedNodes;
    /* Built lazily: usually every live node was visited */
    let original: Set<unknown> | null = null;
    const getOriginal = (): Set<unknown> => {
      if (!original) {
        original = setCreate();
        arrayForEach(before, (beforeNode: Node) => {
          setAdd(original, beforeNode);
        });
      }

      return original;
    };

    for (let round = 0; ; round++) {
      const live = collectLiveNodes(root);
      const containers: Node[] = [root];
      let pending = false;

      arrayForEach(live, (node: Node) => {
        if (readNodeType(node) === NODE_TYPE.documentFragment) {
          /* An open shadow root under the root */
          arrayPush(containers, node);
        } else if (!pending && !setHas(visited, node)) {
          pending = setHas(getOriginal(), node);
        }
      });

      if (!pending) {
        return;
      }

      if (round >= MAX_UNVISITED_ROUNDS) {
        throw typeErrorCreate(TREE_KEPT_CHANGING);
      }

      arrayForEach(containers, (container: Node, index: number) => {
        sanitizeUnvisitedIn(container, index > 0, root, getOriginal());
      });
    }
  };

  /**
   * IN_PLACE pre-pass: sever all patch linkage before the walk, so no patch
   * can fire mid-walk into a part of the tree the walker already passed.
   * Removes range markers (processing instructions, comments with markup)
   * and strips linkage attributes. It cannot undo a patch that already fired.
   *
   * TODO: if the shipped feature can patch through `for` on <label>/<output>,
   * drop that pair here too.
   *
   * @param root the in-place root to sweep
   */
  const neutralizePatchLinkage = function (root: Node): void {
    if (!isSafeForXml()) {
      return;
    }

    walkTree(root, (node) => {
      const nodeType = readNodeType(node);

      // Range markers: processing instructions, comments with markup
      if (
        nodeType === NODE_TYPE.processingInstruction ||
        (nodeType === NODE_TYPE.comment &&
          regExpTest(COMMENT_MARKUP_PROBE, (node as any).data))
      ) {
        /* Not the root: the walk decides about that one */
        const parentNode = node === root ? null : getParentNode(node);
        if (parentNode) {
          arrayPush(getRemoved(), { element: node });
          removeChild(parentNode, node);
        }

        return false;
      }

      // Linkage attributes, through the cached lookup: a form child named
      // "hasAttribute" cannot hide them
      if (nodeType === NODE_TYPE.element) {
        const element = node as Element;
        const patchsrc = getAttributeNode(element, 'patchsrc');
        if (patchsrc) {
          stripAttributeNode(element, patchsrc, 'patchsrc');
        }

        const linkage = getAttributeNode(element, 'for');
        if (
          linkage &&
          isPatchLinkageAttribute('for', transformCase(readNodeName(node)))
        ) {
          stripAttributeNode(element, linkage, 'for');
        }
      }

      return true;
    });
  };

  return {
    saveTracking,
    startTracking,
    restoreTracking,
    markVisited,
    unmarkVisited,
    neutralizeSubtree,
    neutralizePatchLinkage,
    collectLiveNodes,
    observeMirrorTargets,
    neutralizeMirrorCopies,
    sanitizeUnvisitedNodes,
    neutralizeDiscarded,
    failClosed,
  };
}
