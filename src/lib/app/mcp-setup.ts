export const mcpClients = ['Claude Code', 'Claude Desktop', 'Codex', 'T3 Code'] as const;
export type McpClient = typeof mcpClients[number];
export const keyPlaceholder = 'pdm_your_token_here';

export function mcpSnippet(client: McpClient, url: string, token = keyPlaceholder) {
 const headers = { Authorization: 'Bearer ' + token };
 switch (client) {
  case 'Claude Code':
   return `claude mcp add --transport http --scope user pindrop '${url}' --header 'Authorization: ${headers.Authorization}'`;
  case 'Claude Desktop':
   // The desktop config file launches stdio processes. The hosted connector
   // offered separately on this page does not need the bridge or Node.
   return JSON.stringify({ mcpServers: { pindrop: {
    command: 'npx',
    args: ['-y', 'mcp-remote@0.18.3', url, '--no-oauth', '--header', 'X-API-Key:' + token]
   } } }, null, 2);
  case 'Codex':
   return `[mcp_servers.pindrop]
url = "${url}"
http_headers = { Authorization = "${headers.Authorization}" }`;
  case 'T3 Code':
   return JSON.stringify({ mcpServers: { pindrop: { url, headers } } }, null, 2);
 }
}
