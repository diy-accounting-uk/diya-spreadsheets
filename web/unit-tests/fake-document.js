// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/fake-document.js
//
// The few parts of a document that the download page's scripts use, for a node:vm context with no
// browser. Elements hold their children, attributes and listeners, and click() runs the listeners.

function createElement(tagName) {
  const listeners = {};
  const classes = new Set();
  const element = {
    tagName,
    children: [],
    attributes: {},
    textContent: "",
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
      contains: (name) => classes.has(name),
    },
    append: (...items) => element.children.push(...items),
    appendChild: (item) => element.children.push(item),
    replaceChildren: (...items) => (element.children = items),
    remove: () => {},
    focus: () => {},
    setAttribute: (name, value) => (element.attributes[name] = value),
    addEventListener: (type, listener) => (listeners[type] = [...(listeners[type] || []), listener]),
    click: () => (listeners.click || []).forEach((listener) => listener({ preventDefault: () => {} })),
  };
  return element;
}

export function fakeDocument() {
  const byId = {};
  return {
    body: createElement("body"),
    createElement,
    getElementById: (id) => (byId[id] = byId[id] || createElement("div")),
  };
}

// Every element under this one, in document order.
export function descendants(element) {
  return element.children.filter((child) => child.tagName).flatMap((child) => [child, ...descendants(child)]);
}

// A siteText that answers in another language for the ids it is given, and in English for the rest.
export function siteTextFrom(translations) {
  return (id, english, values) => (translations[id] || english).replace(/\{([A-Za-z]+)\}/g, (place, name) => values[name]);
}
