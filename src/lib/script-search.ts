import Sanscript from "@indic-transliteration/sanscript";

const joiners = /[\u200C\u200D]/g;
const devanagari = /\p{Script=Devanagari}+/gu;

export function normalizeSearchCharacters(text: string) {
  return text.normalize("NFKC").replace(joiners, "");
}

export function romanizeDevanagari(text: string) {
  return normalizeSearchCharacters(text).replace(devanagari, (word) =>
    Sanscript.t(word, "devanagari", "iast", { syncope: true }).normalize("NFD").replace(/\p{M}/gu, ""));
}
