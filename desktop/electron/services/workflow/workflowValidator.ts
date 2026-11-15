/**
 * workflowValidator.ts
 *
 * Phase 15D: Real Canvas Workflow Graph Validation.
 * Detects circular dependencies, type-incompatible connections, missing required inputs,
 * duplicate edges, and invalid node configurations.
 */

import {
  WorkflowDefinition,
  WorkflowValidationResult,
  ValidationErrorItem,
  WorkflowNode,
  WorkflowEdge,
} from "./workflowTypes.js";

export class WorkflowValidator {
  /**
   * Validates a workflow definition completely.
   */
  public validate(workflow: WorkflowDefinition): WorkflowValidationResult {
    const errors: ValidationErrorItem[] = [];
    const warnings: string[] = [];

    const nodeMap = new Map<string, WorkflowNode>();
    for (const node of workflow.nodes) {
      if (nodeMap.has(node.id)) {
        errors.push({
          code: "INVALID_NODE_CONFIG",
          nodeId: node.id,
          message: `Duplikasi definisi node ID: '${node.id}'.`,
        });
      }
      nodeMap.set(node.id, node);
    }

    // 1. Edge validation & missing node detection
    const edgeKeySet = new Set<string>();
    const incomingEdgesByNode = new Map<string, WorkflowEdge[]>();

    for (const edge of workflow.edges) {
      const sourceNode = nodeMap.get(edge.sourceNodeId);
      const targetNode = nodeMap.get(edge.targetNodeId);

      if (!sourceNode) {
        errors.push({
          code: "MISSING_NODE",
          nodeId: edge.sourceNodeId,
          edgeId: edge.id,
          message: `Edge '${edge.id}' merujuk pada source node yang tidak ada: '${edge.sourceNodeId}'.`,
        });
        continue;
      }
      if (!targetNode) {
        errors.push({
          code: "MISSING_NODE",
          nodeId: edge.targetNodeId,
          edgeId: edge.id,
          message: `Edge '${edge.id}' merujuk pada target node yang tidak ada: '${edge.targetNodeId}'.`,
        });
        continue;
      }

      // Port existence check
      const sourcePort = sourceNode.outputs.find((p) => p.id === edge.sourcePortId);
      const targetPort = targetNode.inputs.find((p) => p.id === edge.targetPortId);

      if (!sourcePort) {
        errors.push({
          code: "INVALID_PORT",
          nodeId: sourceNode.id,
          edgeId: edge.id,
          portId: edge.sourcePortId,
          message: `Source node '${sourceNode.id}' tidak memiliki output port '${edge.sourcePortId}'.`,
        });
      }
      if (!targetPort) {
        errors.push({
          code: "INVALID_PORT",
          nodeId: targetNode.id,
          edgeId: edge.id,
          portId: edge.targetPortId,
          message: `Target node '${targetNode.id}' tidak memiliki input port '${edge.targetPortId}'.`,
        });
      }

      // Port type compatibility check
      if (sourcePort && targetPort) {
        if (
          sourcePort.dataType !== "any" &&
          targetPort.dataType !== "any" &&
          sourcePort.dataType !== targetPort.dataType
        ) {
          errors.push({
            code: "PORT_TYPE_MISMATCH",
            edgeId: edge.id,
            nodeId: targetNode.id,
            message: `Tipe port tidak kompatibel: '${sourcePort.dataType}' dari node '${sourceNode.id}' tidak dapat disambungkan ke '${targetPort.dataType}' pada node '${targetNode.id}'.`,
          });
        }
      }

      // Duplicate edge check
      const edgeKey = `${edge.sourceNodeId}:${edge.sourcePortId}->${edge.targetNodeId}:${edge.targetPortId}`;
      if (edgeKeySet.has(edgeKey)) {
        errors.push({
          code: "DUPLICATE_EDGE",
          edgeId: edge.id,
          nodeId: targetNode.id,
          message: `Duplikasi koneksi antar port: '${edgeKey}'.`,
        });
      }
      edgeKeySet.add(edgeKey);

      // Track incoming edges
      const inList = incomingEdgesByNode.get(edge.targetNodeId) || [];
      inList.push(edge);
      incomingEdgesByNode.set(edge.targetNodeId, inList);
    }

    // 2. Missing required inputs check
    for (const node of workflow.nodes) {
      const incoming = incomingEdgesByNode.get(node.id) || [];
      const connectedPortIds = new Set(incoming.map((e) => e.targetPortId));

      for (const inputPort of node.inputs) {
        if (inputPort.required && !connectedPortIds.has(inputPort.id)) {
          // If port is required and has no incoming edge, check if config provides static fallback
          if (!node.config || node.config[inputPort.id] === undefined) {
            errors.push({
              code: "MISSING_REQUIRED_INPUT",
              nodeId: node.id,
              portId: inputPort.id,
              message: `Node '${node.id}' (${node.title}) membutuhkan input pada port '${inputPort.name}' (${inputPort.id}).`,
            });
          }
        }
      }
    }

    // 3. Cycle Detection (Circular Dependency) using DFS with 3-color graph coloring
    const visited = new Map<string, number>(); // 0: unvisited, 1: visiting, 2: visited
    const adjacency = new Map<string, string[]>();

    for (const node of workflow.nodes) {
      adjacency.set(node.id, []);
    }
    for (const edge of workflow.edges) {
      if (nodeMap.has(edge.sourceNodeId) && nodeMap.has(edge.targetNodeId)) {
        adjacency.get(edge.sourceNodeId)?.push(edge.targetNodeId);
      }
    }

    const currentCyclePath: string[] = [];
    const hasCycle = (nodeId: string): boolean => {
      visited.set(nodeId, 1);
      currentCyclePath.push(nodeId);

      const neighbors = adjacency.get(nodeId) || [];
      for (const neighbor of neighbors) {
        const state = visited.get(neighbor) || 0;
        if (state === 1) {
          // Cycle found!
          currentCyclePath.push(neighbor);
          return true;
        }
        if (state === 0) {
          if (hasCycle(neighbor)) return true;
        }
      }

      visited.set(nodeId, 2);
      currentCyclePath.pop();
      return false;
    };

    for (const node of workflow.nodes) {
      if ((visited.get(node.id) || 0) === 0) {
        if (hasCycle(node.id)) {
          errors.push({
            code: "CIRCULAR_DEPENDENCY",
            nodeId: node.id,
            message: `Terdeteksi siklus dependensi (circular dependency): ${currentCyclePath.join(" -> ")}.`,
          });
          break; // Stop after reporting cycle
        }
      }
    }

    // 4. Node configuration sanity checks
    for (const node of workflow.nodes) {
      if (node.kind === "google_flow_video") {
        const hasPrompt = !!node.config?.prompt || incomingEdgesByNode.get(node.id)?.some((e) => e.targetPortId === "prompt_in");
        if (!hasPrompt) {
          errors.push({
            code: "INVALID_NODE_CONFIG",
            nodeId: node.id,
            message: `Node Google Flow Video '${node.id}' tidak memiliki prompt visual.`,
          });
        }
      }
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
    };
  }
}

export const workflowValidator = new WorkflowValidator();
