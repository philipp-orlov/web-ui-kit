// Copyright (c) 2026 Philipp Orlov

// Presentations without a framework: the slides as immutable data (model, themes, shapes), every edit as a function (commands),
// .pptx files (pptx-read, pptx-write), and what is on the screen: the history and the clipboard (deck-editor), the slide that is
// edited (stage), the column of slides (slide-list), the show and the printer (show). The Angular component `ui-presentation`
// in @web-ui-kit/angular/presentation puts a toolbar around it.
export * from './model';
export * from './themes';
export * from './shapes';
export * from './commands';
export * from './render';
export * from './pptx-read';
export * from './pptx-write';
export * from './deck-editor';
export * from './stage';
export * from './slide-list';
export * from './show';
