/**
 * @file src/index.mts
 * @description Public API for `io.github.awesome-os.cap-game-dna`:
 * Clean TypeScript catalog, Basket compatibility composer, dynamic element notebook
 * generator, and static interactive HTML5 Notebook Portal (powered by `cap-notebook`).
 */
export {
  composeBasket,
  generateElementNotebookMarkdown,
  getElement,
  listCategories,
  loadCatalog,
  searchElements,
  type BasketComposition,
  type BasketWarning,
  type ElementSearchFilter,
  type GameDnaCatalog,
  type GameDnaElement,
  type GameDnaInterfaces,
  type GameDnaModuleRef,
  type GameDnaParam,
  type GameDnaVariant,
} from './catalog.mts';

export {
  listNotebooks,
  parseMarkdownNotebook,
  renderGameDnaPortalHtml,
  renderMarkdownToHtml,
  type CodeCell,
  type CodeExecMode,
  type GameDnaPortalOptions,
  type MarkdownCell,
  type NotebookCell,
  type NotebookCellKind,
  type ParsedNotebook,
} from './notebook.mts';
