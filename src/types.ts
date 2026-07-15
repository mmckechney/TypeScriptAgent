export type ResponseInputContent = {
  type?: string;
  text?: string;
};

export type ResponseInputItem = {
  role?: string;
  content?: string | ResponseInputContent[];
};

export type FoundryResponsesRequest = {
  input?: string | ResponseInputItem[];
  metadata?: Record<string, unknown>;
  stream?: boolean;
};

export type AgentTurnResult = {
  text: string;
  model: string;
};

export type FoundryResponse = {
  id: string;
  object: "response";
  created_at: number;
  status: "completed";
  error: null;
  incomplete_details: null;
  model: string;
  output: [
    {
      id: string;
      type: "message";
      status: "completed";
      role: "assistant";
      content: [
        {
          type: "output_text";
          text: string;
          annotations: [];
        }
      ];
    }
  ];
  output_text: string;
  metadata: Record<string, unknown>;
};
