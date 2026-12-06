# ChatTidy

A Chrome extension that lets people pick specific past chats on AI chat websites and delete them together, without deleting everything.

## Language

**Platform**:
An AI chat website ChatTidy supports (currently ChatGPT and Claude).
_Avoid_: Site, provider, service

**Chat**:
One conversation a user has had on a Platform.
_Avoid_: Conversation, thread

**Selection**:
The set of Chats the user has marked for deletion.
_Avoid_: Checked items, queue

**Purge**:
One confirmed run that deletes the Chats in a Selection. From confirmation it owns those Chats, and the Selection starts over.
_Avoid_: Batch, job, bulk delete

**Protected Chat**:
A Chat the user has starred or pinned on its Platform. Bulk selection skips it; it can only be selected one at a time.
_Avoid_: Favorite, important chat

**Project**:
A Platform's own grouping of Chats. ChatTidy can filter by it but never deletes it.
_Avoid_: Folder, collection

**Workspace**:
The account context active in the Platform tab (a Claude organization, or a ChatGPT personal account or Team workspace). ChatTidy works only on this one.
_Avoid_: Org, account, tenant

**Share Link**:
A public URL a Platform creates so others can read a Chat. Deleting a Chat with ChatTidy also revokes its Share Link.
_Avoid_: Public link, shared conversation
