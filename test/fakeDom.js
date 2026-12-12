// Just enough of a browser's document to draw Markdown into and read back as HTML-like text.
class Node {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
  }

  append(...nodes) {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes) {
    this.children = nodes;
  }

  addEventListener() {}

  setAttribute() {}

  get lastChild() {
    return this.children[this.children.length - 1];
  }

  set textContent(text) {
    this.children = [text];
  }

  get outline() {
    const tag = this.tagName.toLowerCase();
    const notes = [this.className && ` class="${this.className}"`, this.start > 1 && ` start="${this.start}"`];
    const inside = this.children.map((child) => (typeof child === 'string' ? child : child.outline)).join('');
    return `<${tag}${notes.filter(Boolean).join('')}>${inside}</${tag}>`;
  }
}

module.exports = { createElement: (tag) => new Node(tag) };
