const { readablePage } = require('../../services/reading');
Page(readablePage(require('../../services/storyEditor').editorDefinition('text')));
