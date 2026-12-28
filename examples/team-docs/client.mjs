// Bind each open document to its original workspace, even after a UI switch.
export function teamDocs(client, workspaceId, cell = "team-docs") {
  if (!workspaceId) throw new Error("Select a workspace")
  const call = (path, method, data) =>
    client.request(cell, path, { method, data, workspace: workspaceId }).then(response => response.body)
  return {
    plan: () => call("/plan", "GET"),
    read: () => call("/document", "GET"),
    progress: () => call("/progress", "GET"),
    saveProgress: offset => call("/progress", "PUT", { offset }),
    save: text => call("/document", "PUT", { text }),
    clear: () => call("/document", "DELETE"),
  }
}
