#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { OuraClient } from "./oura-client.js";
import { registerTools } from "./tools.js";

const token = process.env.OURA_PERSONAL_ACCESS_TOKEN;
if (!token) {
  console.error(
    [
      "OURA_PERSONAL_ACCESS_TOKEN is not set.",
      "",
      "1. Create a token at https://cloud.ouraring.com/personal-access-tokens",
      "2. Add this server with the token, e.g.:",
      "   claude mcp add oura -e OURA_PERSONAL_ACCESS_TOKEN=<your-token> -- npx -y github:whiteio/oura-mcp",
    ].join("\n"),
  );
  process.exit(1);
}

const server = new McpServer({ name: "oura-mcp", version: "0.1.0" });
registerTools(server, new OuraClient(token));

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("oura-mcp running on stdio");
