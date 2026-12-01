import dompurify from 'dompurify';

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

const element = dompurify.sanitize('<p>', { RETURN_DOM: true });
const fragment = dompurify.sanitize('<p>', { RETURN_DOM_FRAGMENT: true });
const fragmentWithReturnDom = dompurify.sanitize('<p>', {
  RETURN_DOM: true,
  RETURN_DOM_FRAGMENT: true,
});

const elementOrNull: Equals<typeof element, Element | null> = true;
const fragmentOrNull: Equals<typeof fragment, DocumentFragment | null> = true;
const fragmentWithReturnDomOrNull: Equals<
  typeof fragmentWithReturnDom,
  DocumentFragment | null
> = true;
