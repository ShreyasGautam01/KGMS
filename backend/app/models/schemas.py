from pydantic import BaseModel, Field
from typing import List, Optional, Dict, Any
from enum import Enum
from datetime import datetime

class NodeType(str, Enum):
    DEFINITION = "Definition"
    FEATURE = "Feature"
    PRO = "Pro"
    CON = "Con"
    EXAMPLE = "Example"

class EdgePredicate(str, Enum):
    ENABLES = "ENABLES"
    EXTENDS = "EXTENDS"
    PART_OF = "PART_OF"
    EXEMPLIFIES = "EXEMPLIFIES"
    CONTRADICTS = "CONTRADICTS"
    ANALOGOUS_TO = "ANALOGOUS_TO"
    RELATES_TO = "RELATES_TO"

class NoteCreate(BaseModel):
    title: str
    content: str  # HTML or markdown from TipTap editor
    images: Optional[List[str]] = None

class NoteResponse(BaseModel):
    id: str
    title: str
    content: str
    createdAt: datetime
    updatedAt: Optional[datetime] = None
    subNodeCount: int = 0
    images: List[str] = []

class MicroBlockSchema(BaseModel):
    id: str
    type: NodeType
    content: str
    title: Optional[str] = None

class EdgeProposal(BaseModel):
    source_id: str
    target_id: str
    predicate: EdgePredicate
    confidence: float = 1.0
    verbalLabel: Optional[str] = None
    rationale: Optional[str] = None

class StagingStatus(str, Enum):
    PENDING = "PENDING"
    APPROVED = "APPROVED"
    DISMISSED = "DISMISSED"

class StagingSource(str, Enum):
    EXTRACTION = "extraction"
    QUICK_FIX = "quick_fix"
    DEEP_OPTIMIZATION = "deep_optimization"
    TRUSTED_SOURCE = "trusted_source"

class StagingItem(BaseModel):
    id: str
    type: str  # "node" or "edge"
    data: Dict[str, Any]  # Details of node or edge proposed
    status: StagingStatus = StagingStatus.PENDING
    source: StagingSource = StagingSource.EXTRACTION
    createdAt: datetime = Field(default_factory=datetime.utcnow)
    dependencyStatus: Optional[Dict[str, Any]] = None

class ExtractionResult(BaseModel):
    nodes: List[MicroBlockSchema] = []
    edges: List[EdgeProposal] = []

class QueryRequest(BaseModel):
    query: str
    mode: str = "natural" # "natural" | "structural" | "semantic"

class QueryResponse(BaseModel):
    nodes: List[Dict[str, Any]]
    edges: List[Dict[str, Any]]
    highlightedPath: List[str] = []
    cypher: Optional[str] = None

class OptimizationResult(BaseModel):
    suggestions: List[StagingItem] = []


# --- Generic API Response Models ---

class StatusResponse(BaseModel):
    """Generic status response for simple operations."""
    status: str
    message: str

class StagingActionResponse(BaseModel):
    """Response for staging approve/dismiss/restore actions."""
    status: str
    message: str
    approved_ids: List[str] = []
    dismissed_ids: List[str] = []
    restored_id: Optional[str] = None

class TrustedSourceCitation(BaseModel):
    """Verified authoritative source retrieved for grounding."""
    id: str
    title: str
    url: str
    domain: str
    trustTier: str  # "PEER_REVIEWED" | "INSTITUTIONAL" | "REFERENCE" | "USER_PROVIDED"
    provider: str   # "OpenAlex" | "Wikipedia" | "arXiv" | "Gemini Search" | "User URL"
    publishedYear: Optional[int] = None
    citationCount: Optional[int] = None
    venue: Optional[str] = None
    snippet: Optional[str] = None

class HeadingSectionResult(BaseModel):
    """Synthesized source-cited study notes for a single heading."""
    heading: str
    summaryHtml: str
    citationIds: List[str] = []

class ConsolidationResponse(BaseModel):
    """Response for note consolidation operations."""
    status: str
    message: str
    total_extracted: int = 0
    added_to_staging: int = 0
    total_added: int = 0
    failed: int = 0
    suggested_headings: List[str] = []
    generated_sections: List[HeadingSectionResult] = []
    generated_sources: List[TrustedSourceCitation] = []

class QuickFixRequest(BaseModel):
    """Request payload for targeted quick-fix scans."""
    type: str = "all"  # "duplicates" | "orphans" | "consistency" | "all"

class OptimizationActionResponse(BaseModel):
    """Response for optimization actions (quick-fix, deep-analysis)."""
    status: str
    message: str
    added_count: int = 0

class OptimizationStatusResponse(BaseModel):
    """Live status for background deep-analysis optimization."""
    running: bool = False
    status: str = "idle"  # "idle" | "running" | "completed" | "failed"
    progress: int = 0
    added_count: int = 0
    message: str = ""
    last_run: Optional[datetime] = None

class ImageUploadResponse(BaseModel):
    """Response after uploading a note image."""
    imageUrl: str

class HealthConfig(BaseModel):
    """API key configuration status."""
    gemini_configured: bool = False
    groq_configured: bool = False
    cohere_configured: bool = False

class HealthResponse(BaseModel):
    """Health check response."""
    status: str
    neo4j: str
    config: HealthConfig


# --- Manual Graph Creation & Command Models ---

class ManualNodeCreate(BaseModel):
    """Request to manually create a MicroBlock concept under a Topic."""
    topic_name: str
    type: NodeType = NodeType.DEFINITION
    title: str
    content: str
    id: Optional[str] = None
    citations: Optional[List[Dict[str, Any]]] = None

class ManualNodeUpdate(BaseModel):
    """Request to manually refine an existing MicroBlock."""
    title: Optional[str] = None
    type: Optional[NodeType] = None
    content: Optional[str] = None

class ManualEdgeCreate(BaseModel):
    """Request to manually connect two Topics or MicroBlocks (accepts canonical predicates or natural linking phrases)."""
    source_id: str
    target_id: str
    predicate: str
    confidence: float = 1.0
    verbalLabel: Optional[str] = None
    rationale: Optional[str] = None
    flip_on_passive: bool = True

class ManualEdgeDelete(BaseModel):
    """Request to delete a specific relational edge."""
    source_id: str
    target_id: str
    predicate: str

class ManualEdgeUpdate(BaseModel):
    """Request to update an existing edge's predicate, verbal phrase, direction, or rationale."""
    source_id: str
    target_id: str
    old_predicate: str
    new_predicate: str
    verbalLabel: Optional[str] = None
    rationale: Optional[str] = None
    flip_direction: bool = False

class StagingItemUpdate(BaseModel):
    """Request to refine an AI-staged edge before approval (flip direction, change predicate or verbal linking phrase)."""
    predicate: Optional[str] = None
    verbalLabel: Optional[str] = None
    rationale: Optional[str] = None
    flip_direction: bool = False

class GraphCommandRequest(BaseModel):
    """CLI-style command to create or connect nodes/topics."""
    command: str

class GraphCommandResponse(BaseModel):
    """Structured result from executing a manual graph command."""
    status: str
    action: str  # "create_node" | "create_edge"
    message: str
    node: Optional[Dict[str, Any]] = None
    edge: Optional[Dict[str, Any]] = None


# --- Heading-Based Trusted Knowledge Generation Models ---

class HeadingKnowledgeRequest(BaseModel):
    """Request to retrieve trusted sources and synthesize knowledge for note headings."""
    note_id: Optional[str] = None
    topic_title: str
    headings: List[str]
    existing_content: str = ""
    strict_trusted_only: bool = True
    include_wikipedia: bool = True
    custom_urls: List[str] = []
    queue_to_staging: bool = True

class HeadingKnowledgeResponse(BaseModel):
    """Structured output containing verified sources, heading notes, and graph proposals."""
    status: str
    message: str
    topic_title: str
    sources: List[TrustedSourceCitation] = []
    sections: List[HeadingSectionResult] = []
    nodes: List[Dict[str, Any]] = []
    edges: List[Dict[str, Any]] = []
    added_to_staging: int = 0


# --- Spaced Repetition Review Models ---

class ReviewNodeRequest(BaseModel):
    """Learner self-assessment after attempting active recall on a MicroBlock."""
    recalled: bool

class ReviewNodeResponse(BaseModel):
    """Updated SM-2 scheduling metadata for a reviewed MicroBlock."""
    id: str
    reviewCount: int
    intervalDays: int
    easeFactor: float
    lastReviewedAt: str
    nextReviewAt: str
