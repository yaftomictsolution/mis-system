"use client";

import { useLayoutEffect, useRef } from "react";
import { useLanguage } from "../../../app/context/LanguageContext";

const TRANSLATABLE_ATTRIBUTES = ["placeholder", "title", "aria-label", "alt"] as const;
const ARABIC_SCRIPT_PATTERN = /[\u0600-\u06FF]/;
const DIGIT_PATTERN = /\d/;
const DYNAMIC_CODE_PATTERN = /^[A-Z]{2,}[-_\s/][A-Z0-9_/\-\s.]+$/;

function containsArabicScript(value: string): boolean {
  return ARABIC_SCRIPT_PATTERN.test(value);
}

function looksLikeDynamicValue(value: string): boolean {
  const text = value.trim();
  if (!text) return false;

  // Numeric values, currency values, dates, percentages, and generated codes must
  // stay under React's control. Otherwise the mutation observer can freeze the
  // first rendered value, such as a summary card initially showing "0".
  if (DIGIT_PATTERN.test(text)) return true;
  if (DYNAMIC_CODE_PATTERN.test(text)) return true;

  return false;
}

function shouldSkipElement(element: Element | null): boolean {
  if (!element) return true;
  if (!(element instanceof HTMLElement)) return false;
  if (element.closest("[data-no-auto-translate='true']")) return true;

  return ["SCRIPT", "STYLE", "NOSCRIPT", "CODE", "PRE"].includes(element.tagName);
}

export default function DashboardAutoTranslator() {
  const { tr } = useLanguage();
  const textOriginalsRef = useRef<WeakMap<Text, string>>(new WeakMap());
  const attrOriginalsRef = useRef<WeakMap<HTMLElement, Record<string, string>>>(new WeakMap());

  useLayoutEffect(() => {
    const root = document.querySelector<HTMLElement>("[data-dashboard-i18n-root]") ?? document.body;
    if (!root) return;

    const textOriginals = textOriginalsRef.current;
    const attrOriginals = attrOriginalsRef.current;

    const translateTextNode = (node: Text) => {
      const parent = node.parentElement;
      if (!parent || shouldSkipElement(parent)) return;

      const raw = node.textContent ?? "";
      if (!raw.trim()) return;

      if (looksLikeDynamicValue(raw)) {
        textOriginals.delete(node);
        return;
      }

      if (!textOriginals.has(node) && containsArabicScript(raw)) {
        return;
      }

      if (!textOriginals.has(node)) {
        textOriginals.set(node, raw);
      }

      let original = textOriginals.get(node) ?? raw;
      const translatedOriginal = tr(original);
      if (raw !== original && raw !== translatedOriginal) {
        textOriginals.set(node, raw);
        original = raw;
      }

      const translated = tr(original);
      if (node.textContent !== translated) {
        node.textContent = translated;
      }
    };

    const translateAttributes = (element: HTMLElement) => {
      if (shouldSkipElement(element)) return;

      let stored = attrOriginals.get(element);
      if (!stored) {
        stored = {};
        attrOriginals.set(element, stored);
      }

      for (const attr of TRANSLATABLE_ATTRIBUTES) {
        const current = element.getAttribute(attr);
        if (!current || !current.trim()) continue;

        if (!stored[attr] && containsArabicScript(current)) {
          continue;
        }

        if (!stored[attr]) {
          stored[attr] = current;
        }

        const translated = tr(stored[attr]);
        if (element.getAttribute(attr) !== translated) {
          element.setAttribute(attr, translated);
        }
      }
    };

    const translateTree = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        translateTextNode(node as Text);
        return;
      }

      if (!(node instanceof HTMLElement)) return;

      translateAttributes(node);

      const textWalker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      while (textWalker.nextNode()) {
        translateTextNode(textWalker.currentNode as Text);
      }

      node.querySelectorAll<HTMLElement>("*").forEach((element) => {
        translateAttributes(element);
      });
    };

    translateTree(root);

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === "characterData" && mutation.target instanceof Text) {
          translateTextNode(mutation.target);
        }

        if (mutation.type === "attributes" && mutation.target instanceof HTMLElement) {
          translateAttributes(mutation.target);
        }

        mutation.addedNodes.forEach((node) => {
          translateTree(node);
        });
      }
    });

    observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...TRANSLATABLE_ATTRIBUTES],
    });

    return () => observer.disconnect();
  }, [tr]);

  return null;
}
