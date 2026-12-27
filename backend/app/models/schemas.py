from datetime import datetime
from enum import Enum
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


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
    content: str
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
    type: str
    data: Dict[str, Any]
    status: StagingStatus = StagingStatus.PENDING
    source: StagingSource = StagingSource.EXTRACTION
    createdAt: datetime = Field(default_factory=datetime.utcnow)
    dependencyStatus: Optional[Dict[str, Any]] = None


class ExtractionResult(BaseModel):
    nodes: List[MicroBlockSchema] = []
    edges: List[EdgeProposal] = []


class QueryRequest(BaseModel):
    query: str
    mode: str = "natural"


class QueryResponse(BaseModel):
    nodes: List[Dict[str, Any]]
    edges: List[Dict[str, Any]]
    highlightedPath: List[str] = []
    cypher: Optional[str] = None


class OptimizationResult(BaseModel):
    suggestions: List[StagingItem] = []


class StatusResponse(BaseModel):
    status: str
    message: str


class StagingActionResponse(StatusResponse):
    approved_ids: List[str] = []
    dismissed_ids: List[str] = []
    restored_id: Optional[str] = None


class TrustedSourceCitation(BaseModel):
    id: str
    title: str
    url: str
    domain: str
    trustTier: str
    provider: str
    publishedYear: Optional[int] = None
    citationCount: Optional[int] = None
    venue: Optional[str] = None
    snippet: Optional[str] = None


class HeadingSectionResult(BaseModel):
    heading: str
    summaryHtml: str
    citationIds: List[str] = []


class ConsolidationResponse(StatusResponse):
    total_extracted: int = 0
    added_to_staging: int = 0
    total_added: int = 0
    failed: int = 0
    suggested_headings: List[str] = []
    generated_sections: List[HeadingSectionResult] = []
    generated_sources: List[TrustedSourceCitation] = []


class QuickFixRequest(BaseModel):
    type: str = "all"


class OptimizationActionResponse(StatusResponse):
    added_count: int = 0


class OptimizationStatusResponse(BaseModel):
    running: bool = False
    status: str = "idle"
    progress: int = 0
    added_count: int = 0
    message: str = ""
    last_run: Optional[datetime] = None


class ImageUploadResponse(BaseModel):
    imageUrl: str


class HealthConfig(BaseModel):
    gemini_configured: bool = False
    groq_configured: bool = False
    cohere_configured: bool = False


class HealthResponse(BaseModel):
    status: str
    neo4j: str
    config: HealthConfig


class ManualNodeCreate(BaseModel):
    topic_name: str
    type: NodeType = NodeType.DEFINITION
    title: str
    content: str
    id: Optional[str] = None
    citations: Optional[List[Dict[str, Any]]] = None


class ManualNodeUpdate(BaseModel):
    title: Optional[str] = None
    type: Optional[NodeType] = None
    content: Optional[str] = None


class ManualEdgeCreate(BaseModel):
    source_id: str
    target_id: str
    predicate: str
    confidence: float = 1.0
    verbalLabel: Optional[str] = None
    rationale: Optional[str] = None
    flip_on_passive: bool = True


class ManualEdgeDelete(BaseModel):
    source_id: str
    target_id: str
    predicate: str


class ManualEdgeUpdate(BaseModel):
    source_id: str
    target_id: str
    old_predicate: str
    new_predicate: str
    verbalLabel: Optional[str] = None
    rationale: Optional[str] = None
    flip_direction: bool = False


class StagingItemUpdate(BaseModel):
    predicate: Optional[str] = None
    verbalLabel: Optional[str] = None
    rationale: Optional[str] = None
    flip_direction: bool = False


class GraphCommandRequest(BaseModel):
    command: str


class GraphCommandResponse(StatusResponse):
    action: str
    node: Optional[Dict[str, Any]] = None
    edge: Optional[Dict[str, Any]] = None


class HeadingKnowledgeRequest(BaseModel):
    note_id: Optional[str] = None
    topic_title: str
    headings: List[str]
    existing_content: str = ""
    strict_trusted_only: bool = True
    include_wikipedia: bool = True
    custom_urls: List[str] = []
    queue_to_staging: bool = True


class HeadingKnowledgeResponse(StatusResponse):
    topic_title: str
    sources: List[TrustedSourceCitation] = []
    sections: List[HeadingSectionResult] = []
    nodes: List[Dict[str, Any]] = []
    edges: List[Dict[str, Any]] = []
    added_to_staging: int = 0


class ReviewNodeRequest(BaseModel):
    recalled: bool


class ReviewNodeResponse(BaseModel):
    id: str
    reviewCount: int
    intervalDays: int
    easeFactor: float
    lastReviewedAt: str
    nextReviewAt: str
