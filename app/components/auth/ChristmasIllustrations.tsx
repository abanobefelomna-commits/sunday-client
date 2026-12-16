"use client";

import React, { useMemo } from "react";
import styles from "./christmas-login-styles";
import {
  arrivalSvg,
  landscapeSvg,
  santaSvg,
  sleighSvg,
} from "./christmas-svg-source";

const santaFaceStart = santaSvg.indexOf('<g stroke="#1a0f2e"');
const santaFaceEnd = santaSvg.indexOf('<g id="shades"');
const santaFace = santaSvg
  .slice(santaFaceStart, santaFaceEnd)
  .replace(/\sid="([^"]+)"/g, "");
const arrivalWithSanta = arrivalSvg.replace(
  '<g id="bigHead" transform="translate(30,8)"></g>',
  `<g id="bigHead" transform="translate(30,8)">${santaFace}</g>`,
);

type SvgNode = Node & { tagName?: string; attributes?: NamedNodeMap; childNodes: NodeListOf<Node> };

function cssModuleClassNames(value: string): string {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .map((name) => styles[name] ?? name)
    .join(" ");
}

function camelCaseAttribute(name: string): string {
  if (name === "class") return "className";
  if (name === "for") return "htmlFor";
  if (name === "xlink:href") return "xlinkHref";
  if (name === "xml:space") return "xmlSpace";
  if (name === "xmlns:xlink") return "xmlnsXlink";
  return name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

function parseInlineStyle(value: string): React.CSSProperties {
  const style: Record<string, string> = {};
  for (const declaration of value.split(";")) {
    const separator = declaration.indexOf(":");
    if (separator < 0) continue;
    const property = declaration.slice(0, separator).trim();
    const content = declaration.slice(separator + 1).trim();
    if (!property || !content) continue;
    const key = property.startsWith("--")
      ? property
      : property.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
    style[key] = content;
  }
  return style as React.CSSProperties;
}

function toReactNode(node: SvgNode, index: number): React.ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
  if (node.nodeType !== Node.ELEMENT_NODE || !node.tagName || !node.attributes) return null;

  const props: Record<string, unknown> = { key: index };
  const classNames: string[] = [];
  for (const attribute of Array.from(node.attributes)) {
    if (attribute.name === "class") {
      classNames.push(attribute.value);
      continue;
    }
    if (attribute.name === "id") {
      props.id = attribute.value;
      // Keep SVG IDs available for <use> links, and mirror animation IDs as
      // classes because CSS selectors target those elements by class name.
      if (styles[attribute.value]) classNames.push(attribute.value);
      continue;
    }
    if (attribute.name === "style") {
      props.style = parseInlineStyle(attribute.value);
      continue;
    }
    props[camelCaseAttribute(attribute.name)] = attribute.value;
  }
  if (classNames.length) props.className = cssModuleClassNames(classNames.join(" "));

  const children = Array.from(node.childNodes)
    .map((child, childIndex) => toReactNode(child as SvgNode, childIndex))
    .filter((child) => child !== null && child !== "\n" && child !== "\r\n");
  return React.createElement(node.tagName, props as React.Attributes, ...children);
}

function parseMarkup(markup: string): React.ReactElement<React.SVGProps<SVGSVGElement>> | null {
  if (typeof window === "undefined" || typeof DOMParser === "undefined") return null;
  const document = new DOMParser().parseFromString(markup, "image/svg+xml");
  if (document.querySelector("parsererror")) return null;
  const root = toReactNode(document.documentElement as SvgNode, 0);
  return React.isValidElement(root)
    ? (root as React.ReactElement<React.SVGProps<SVGSVGElement>>)
    : null;
}

function SvgFromMarkup({
  markup,
  className,
  style,
}: {
  markup: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  // Parse synchronously on the client so imperative scene animations always
  // find the SVG nodes on the first effect pass (the login experience is
  // client-only, so there is no hydration mismatch).
  const tree = useMemo(() => parseMarkup(markup), [markup]);

  if (!tree) return null;
  const rootClassName = className
    ? `${tree.props.className ?? ""} ${className}`.trim()
    : tree.props.className;
  return React.cloneElement(tree, {
    className: rootClassName,
    style: { ...(tree.props.style as React.CSSProperties | undefined), ...style },
    "aria-hidden": true,
  });
}

export function ChristmasLandscape() {
  return <SvgFromMarkup markup={landscapeSvg} />;
}

export function ChristmasSleigh() {
  return <SvgFromMarkup markup={sleighSvg} />;
}

export function ChristmasSanta({
  mood,
  cover = false,
  eyeOffset,
}: {
  mood?: "cool" | "sad" | "wink" | "hop";
  cover?: boolean;
  eyeOffset?: { x: number; y: number };
}) {
  const moodClasses = [mood && styles[mood], cover && styles.cover].filter(Boolean).join(" ");
  return (
    <SvgFromMarkup
      markup={santaSvg}
      className={moodClasses || undefined}
      style={eyeOffset ? {
        "--eyes-x": `${eyeOffset.x}px`,
        "--eyes-y": `${eyeOffset.y}px`,
      } as React.CSSProperties : undefined}
    />
  );
}

export function ChristmasArrivalIllustration({
  className,
}: {
  className?: string;
  direction?: "rtl" | "ltr";
}) {
  // The mirroring transform is applied imperatively by the login experience
  // (same as the reference scene) so the farewell layout can override it.
  return <SvgFromMarkup markup={arrivalWithSanta} className={className} />;
}
