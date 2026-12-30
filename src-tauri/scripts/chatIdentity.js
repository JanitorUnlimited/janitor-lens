// Janitor uses the card title (name) as {{char}} only when Chat name is empty.
// The conversation title and the user's persona are separate identities.
function lensCharacterName(character) {
  for (const value of [character?.chat_name, character?.chatName, character?.name]) {
    if (typeof value !== 'string') continue;
    const name = value.trim().slice(0,128).replace(/[\uD800-\uDBFF]$/, '');
    if (name) return name;
  }
}
