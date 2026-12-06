// Safe rich-text HTML sanitization helpers for Classic lesson notes.

export const LESSON_NOTES_HTML_START = '<div data-lesson-notes-html="1">';

export function sanitizeLessonNotes(source) {
  const safe = document.createElement('div');
  const allowed = new Set(['DIV', 'P', 'UL', 'OL', 'LI', 'BR', 'STRONG', 'EM']);
  const discard = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'SVG', 'MATH', 'FORM']);
  function copy(node, parent) {
    if (node.nodeType === 3) {
      parent.append(document.createTextNode(node.textContent));
    } else if (node.nodeType === 1 && !discard.has(node.tagName)) {
      // Browsers emit B/I for editor commands; store semantic STRONG/EM tags.
      const tag = ({ B: 'STRONG', I: 'EM' })[node.tagName] || node.tagName;
      const target = allowed.has(tag) ? document.createElement(tag.toLowerCase()) : parent;
      [...node.childNodes].forEach(child => copy(child, target));
      if (target !== parent) parent.append(target);
    }
  }
  [...source.childNodes].forEach(node => copy(node, safe));
  return safe;
}

export function lessonNotesHtmlSource(value) {
  if (!value?.startsWith(LESSON_NOTES_HTML_START)) return null;
  const template = document.createElement('template');
  template.innerHTML = value;
  const wrapper = template.content.firstElementChild;
  return wrapper?.getAttribute('data-lesson-notes-html') === '1' ? wrapper : null;
}

export function showLessonNotes(target, value) {
  const htmlSource = lessonNotesHtmlSource(value);
  if (htmlSource) target.replaceChildren(...sanitizeLessonNotes(htmlSource).childNodes);
  else target.textContent = value || '';
}

export function readLessonNotes(target) {
  const safe = sanitizeLessonNotes(target);
  return safe.textContent.trim() ? LESSON_NOTES_HTML_START + safe.innerHTML + '</div>' : '';
}
