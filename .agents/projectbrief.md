# KGMS — Project Brief

## Product Vision
A **personal learning tool and academic note-taking assistant** that transforms raw study notes into a structured, AI-analyzed knowledge graph. The system extracts atomic concepts from notes, discovers relationships between them, and presents a navigable map of how ideas connect — what precedes a concept, what follows it, its hierarchy, category, and cross-domain analogies.

## Core Problem
Traditional note-taking is linear and siloed. Students and self-learners write notes per topic but lose the connections between concepts across topics. KGMS solves this by automatically extracting structured "MicroBlocks" (atomic concepts) and surfacing their relationships — enabling deeper understanding through visible knowledge architecture.

## Target Users
- **Primary**: Individual learners, students, and self-educators
- **Secondary**: Academic researchers managing literature reviews

## MoSCoW Feature Priorities

### Must Have (M)
- **AI-Powered Concept Extraction (Consolidation)**: Automatically break notes into MicroBlocks (Definition, Feature, Pro, Con, Example) with internal + cross-topic relationship discovery
- **Deep Analysis / Optimization**: Scheduled AI scans for duplicate detection, orphan concepts, cross-domain analogies, contradictions, and missing connections
- **Relationship Discovery Interface**: Clearly see what a topic relates to, what succeeds/precedes it, its hierarchy, category, and follow-ups — via navigable graph OR structured table/tree view
- **Staging Inbox with Human-in-the-Loop**: Every AI suggestion goes through user approval before entering the live knowledge graph (no "Approve All" — each item individually reviewed)
- **Semantic Visual Indicators**: Category-based type badges with meaningful colors and symbols:
  - 🔴 Red / ↓ Down arrow → Cons, Disadvantages
  - 🟢 Green / ↑ Up arrow → Pros, Advantages
  - 🔵 Blue / 📘 Book → Definitions
  - 🟣 Purple / ⚙️ Gear → Features, Properties
  - 🟠 Orange / 💡 Lightbulb → Examples
- **Basic Note Editor**: Rich text with bold, italic, headings, indentation, bullet lists. Users may also paste content from external editors.
- **Image Ingestion**: Upload images (diagrams, handwritten notes) for AI extraction via vision models

### Should Have (S)
- **Natural Language + Structural Querying**: Search the graph using plain English or structured type→predicate→type filters
- **Semantic Search**: Vector similarity search across all concepts
- **Graph Visualization**: Interactive Cytoscape graph as an optional exploration view (if simpler tabular/tree views cover the primary use case)
- **Quick Fix Scans**: On-demand duplicate/orphan/consistency checks

### Could Have (C)
- **Multi-User Support**: Shared knowledge graphs, collaborative editing
- **Export / Import**: Export knowledge graph as JSON/CSV/Markdown; import from external note systems
- **Mobile Responsive Layout**: Sidebar collapse, touch-friendly graph navigation

### Won't Have (This Version)
- Real-time collaboration
- Public sharing / publishing
- Integrations with LMS platforms
