// Helpers for .github/workflows/pr-commands.yml.
//
// Maintainers comment /bot or /bot-full on a pull request. The workflow posts the
// matching commands for CodeRabbit and Strix. The comment must be the whole
// command (trimmed, case-insensitive), so prose and code blocks never trigger it.

const { MAINTAINER_ASSOCIATIONS } = require('./pr-policy.cjs');

// CodeRabbit runs one command per comment and needs some commands to be the
// whole comment, so each bot command is posted as its own PR comment.
// `/bot` resumes automatic reviews and asks for an incremental review now:
// `resume` alone only unpauses future reviews, it does not review the current head.
const COMMANDS = {
  '/bot': ['@coderabbitai resume', '@coderabbitai review', '@strix'],
  '/bot-full': ['@coderabbitai full review', '@strix'],
};

function parseCommand(body) {
  const command = String(body || '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(COMMANDS, command) ? command : null;
}

function isMaintainer(comment, repositoryOwner) {
  const user = comment?.user || {};
  if (user.type === 'Bot' || String(user.login || '').endsWith('[bot]')) return false;
  const login = String(user.login || '');
  if (repositoryOwner && login.toLowerCase() === String(repositoryOwner).toLowerCase()) {
    return true;
  }
  return MAINTAINER_ASSOCIATIONS.includes(comment?.author_association);
}

function commandComments(command) {
  return COMMANDS[command] ? [...COMMANDS[command]] : [];
}

module.exports = {
  parseCommand,
  isMaintainer,
  commandComments,
};
