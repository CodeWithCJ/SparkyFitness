# Global AI Service

![The Global AI Service Settings section with one global service](/screenshots/settings/admin/global-ai.png)

One AI service that every account can use, paid by the server. A person without their own service uses this one for Snaps, meals from a photo and the chat. A person with their own service keeps it, unless you turn that off below.

## Use

1. Open **Admin**, then **Global AI Service Settings**.
2. Press **Add New Global AI Service**, pick the provider type, and enter the address, the model and the key.
3. Press **Test Connection**, then save. The service appears under **Global Services** with a **Global** badge.

| Control | Effect |
| --- | --- |
| Allow Users to Configure AI Services | On: each person adds a key of their own. Off: everyone uses only the global service |
| Allow Private Network Endpoints | Lets people point a service of their own at a private address, such as a local Ollama or vLLM. A global service can always use one |
| Global vision AI service | The service used to read a meal photo |
| Add New Global AI Service | The form for another service, with **Test Connection** |
| Pencil on a row | Edit the address, model or key |
| Trash on a row | Delete the service. People who used it fall back to their own or to no AI |
| Badge **Global** | The row is available to every account |

The global key is billed to you, and every account without its own service spends it. A key that is rate limited slows everyone down.

If it does not work, **Test Connection** shows the error from the provider. Check the address, the model name and the key. A global service may use an address on your own network without a switch. **Allow Private Network Endpoints** is for the services your people add themselves, and it lets them reach a private address too.

Next step: [Global Data Providers](/features/settings/admin/data-providers) to share food and exercise libraries the same way.
