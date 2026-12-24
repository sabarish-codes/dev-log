export const openapiSpec = {
  openapi: '3.0.3',

  info: {
    title: 'Developer Logbook API',
    version: '1.0.0',
    description: 'API documentation for Developer Logbook',
  },

  servers: [
    {
      url: 'http://localhost:3000',
    },
  ],

  paths: {
    '/check': {
      get: {
        summary: 'Check API status',
        tags: ['System'],
        responses: {
          '200': { description: 'API is running' },
        },
      },
    },

    '/health': {
      get: {
        summary: 'Check API readiness',
        tags: ['System'],
        responses: {
          '200': {
            description: 'Dependencies healthy',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/HealthResponse' },
              },
            },
          },
          '503': { description: 'Dependency unavailable' },
        },
      },
    },

    '/api/v1/auth/register': {
      post: {
        summary: 'Register a new user',
        tags: ['Auth'],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/RegisterRequest' },
            },
          },
        },
        responses: {
          '201': {
            description: 'User registered successfully',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AuthResponse' },
              },
            },
          },
          '400': { description: 'Validation failed' },
          '409': { description: 'Email already registered' },
        },
      },
    },

    '/api/v1/auth/login': {
      post: {
        summary: 'Log in with credentials',
        tags: ['Auth'],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/LoginRequest' },
            },
          },
        },
        responses: {
          '200': {
            description: 'Login successful',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AuthResponse' },
              },
            },
          },
          '401': { description: 'Invalid email or password' },
        },
      },
    },

    '/api/v1/auth/me': {
      get: {
        summary: 'Get current user profile',
        tags: ['Auth'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Current user profile',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    data: {
                      type: 'object',
                      properties: {
                        user: { $ref: '#/components/schemas/User' },
                      },
                    },
                  },
                },
              },
            },
          },
          '401': { description: 'Unauthorized' },
        },
      },
    },

    '/api/v1/auth/refresh': {
      post: {
        summary: 'Rotate access and refresh tokens',
        tags: ['Auth'],
        description: 'Requires refreshToken cookie',
        responses: {
          '200': {
            description: 'New access token',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    data: {
                      type: 'object',
                      properties: {
                        accessToken: { type: 'string' },
                      },
                    },
                  },
                },
              },
            },
          },
          '401': { description: 'Invalid or missing refresh token' },
        },
      },
    },

    '/api/v1/auth/logout': {
      post: {
        summary: 'Log out user',
        tags: ['Auth'],
        description: 'Revokes refresh token and clears cookie',
        responses: {
          '200': { description: 'Logged out successfully' },
        },
      },
    },

    '/api/v1/logs': {
      post: {
        summary: 'Create a log entry',
        tags: ['Logs'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: [
                  'title',
                  'type',
                  'fixTakeaway',
                  'date',
                  'timespentMinutes',
                ],
                properties: {
                  title: {
                    type: 'string',
                    example: 'Docker host.docker.internal connection failed',
                  },
                  type: {
                    type: 'string',
                    enum: ['bug', 'error', 'config', 'discovery'],
                  },
                  errorMsg: {
                    type: 'string',
                    example: 'ECONNREFUSED 127.0.0.1:5432',
                  },
                  whatHappened: {
                    type: 'string',
                    example: 'API failed to reach DB from inside container',
                  },
                  fixTakeaway: {
                    type: 'string',
                    example: 'Use host.docker.internal on Docker desktop',
                  },
                  link: { type: 'string', example: 'https://docs.docker.com' },
                  date: {
                    type: 'string',
                    format: 'date',
                    example: '2026-11-22',
                  },
                  timespentMinutes: { type: 'integer', example: 45 },
                  project: { type: 'string', example: 'dev-log' },
                  tags: {
                    type: 'array',
                    items: { type: 'string' },
                    example: ['docker', 'networking'],
                  },
                },
              },
            },
            get: {
              summary:
                'List user logs with search, filter, sort and pagination',
              tags: ['Logs'],
              security: [{ bearerAuth: [] }],
              parameters: [
                {
                  name: 'Prefix keyword and "quoted exact phrase" search',
                  in: 'query',
                  schema: { type: 'string', maxLength: 100 },
                  description: 'Search keywords',
                },
                {
                  name: 'type',
                  in: 'query',
                  schema: {
                    type: 'string',
                    enum: ['bug', 'error', 'config', 'discovery'],
                  },
                },
                {
                  name: 'project',
                  in: 'query',
                  schema: { type: 'string' },
                  description: 'Project name',
                },
                {
                  name: 'tags',
                  in: 'query',
                  schema: { type: 'string' },
                  description: 'Comma-separated tags (matches any)',
                },
                {
                  name: 'from',
                  in: 'query',
                  schema: { type: 'string', format: 'date' },
                  description: 'Start date (YYYY-MM-DD)',
                },
                {
                  name: 'to',
                  in: 'query',
                  schema: { type: 'string', format: 'date' },
                  description: 'End date (YYYY-MM-DD)',
                },
                {
                  name: 'sort',
                  in: 'query',
                  schema: {
                    type: 'string',
                    enum: ['newest', 'oldest'],
                    default: 'newest',
                  },
                },
                {
                  name: 'page',
                  in: 'query',
                  schema: { type: 'integer', default: 1 },
                },
                {
                  name: 'limit',
                  in: 'query',
                  schema: { type: 'integer', default: 10, maximum: 50 },
                },
                {
                  name: 'cursor',
                  in: 'query',
                  schema: { type: 'string', maxLength: 256 },
                  description: 'Opaque keyset pagination cursor (base64url)',
                },
              ],
              responses: {
                '200': {
                  description: 'Paginated logs list',
                  content: {
                    'application/json': {
                      schema: {
                        type: 'object',
                        properties: {
                          data: { type: 'array', items: { type: 'object' } },
                          meta: {
                            type: 'object',
                            properties: {
                              total: { type: 'integer' },
                              page: { type: 'integer' },
                              limit: { type: 'integer' },
                              totalCapped: { type: 'boolean' },
                              nextCursor: { type: 'string', nullable: true },
                              prevCursor: { type: 'string', nullable: true },
                            },
                          },
                        },
                      },
                    },
                  },
                },
                '400': { description: 'Bad query parameters' },
                '401': { description: 'Unauthorized' },
              },
            },
          },
        },
        responses: {
          '201': { description: 'Log created successfully' },
          '400': { description: 'Validation failed' },
          '401': { description: 'Unauthorized' },
        },
      },
    },
    '/api/v1/logs/{id}': {
      get: {
        summary: 'Get log details',
        tags: ['Logs'],
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'integer' },
          },
        ],
        responses: {
          '200': { description: 'Log detail' },
          '404': { description: 'Log not found' },
        },
      },
      patch: {
        summary: 'Update log entry',
        tags: ['Logs'],
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'integer' },
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  type: {
                    type: 'string',
                    enum: ['bug', 'error', 'config', 'discovery'],
                  },
                  errorMsg: { type: 'string' },
                  whatHappened: { type: 'string' },
                  fixTakeaway: { type: 'string' },
                  link: { type: 'string' },
                  date: { type: 'string', format: 'date' },
                  timespentMinutes: { type: 'integer' },
                  project: { type: 'string' },
                  tags: { type: 'array', items: { type: 'string' } },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Log updated successfully' },
          '404': { description: 'Log not found' },
        },
      },
      delete: {
        summary: 'Delete log entry',
        tags: ['Logs'],
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'integer' },
          },
        ],
        responses: {
          '200': { description: 'Log deleted successfully' },
          '404': { description: 'Log not found' },
        },
      },
    },
    '/api/v1/stats': {
      get: {
        summary: 'Get user debugging statistics',
        tags: ['Stats'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Total log count and debugging time',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    data: {
                      type: 'object',
                      properties: {
                        stats: {
                          type: 'object',
                          properties: {
                            totalLogs: { type: 'integer', example: 12 },
                            totalTimespentMinutes: {
                              type: 'integer',
                              example: 480,
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          '401': { description: 'Unauthorized' },
        },
      },
    },
    '/api/v1/projects': {
      get: {
        summary: "Get user's projects",
        tags: ['Projects'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Alphabetical list of projects',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    data: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          id: { type: 'integer' },
                          name: { type: 'string', example: 'dev-log' },
                          createdAt: { type: 'string', format: 'date-time' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          '401': { description: 'Unauthorized' },
        },
      },
    },

    '/api/v1/tags': {
      get: {
        summary: "Get user's tags",
        tags: ['Tags'],
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description: 'Alphabetical list of tags',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    data: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          id: { type: 'integer' },
                          name: { type: 'string', example: 'docker' },
                          createdAt: { type: 'string', format: 'date-time' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          '401': { description: 'Unauthorized' },
        },
      },
    },
  },

  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
    schemas: {
      HealthResponse: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['ok', 'not_ready'] },
          checks: {
            type: 'object',
            properties: {
              database: { type: 'boolean' },
              redis: { type: 'boolean' },
            },
            required: ['database', 'redis'],
          },
        },
        required: ['status', 'checks'],
      },
      RegisterRequest: {
        type: 'object',
        required: ['username', 'email', 'password'],
        properties: {
          username: { type: 'string', example: 'developer' },
          email: { type: 'string', format: 'email', example: 'dev@devlog.io' },
          password: {
            type: 'string',
            format: 'password',
            minLength: 8,
            example: 'Password123!',
          },
        },
      },
      LoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email', example: 'dev@devlog.io' },
          password: {
            type: 'string',
            format: 'password',
            example: 'Password123!',
          },
        },
      },
      User: {
        type: 'object',
        properties: {
          id: { type: 'integer', example: 1 },
          username: { type: 'string', example: 'developer' },
          email: { type: 'string', example: 'dev@devlog.io' },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      AuthResponse: {
        type: 'object',
        properties: {
          data: {
            type: 'object',
            properties: {
              user: { $ref: '#/components/schemas/User' },
              accessToken: { type: 'string', example: 'eyJhbGciOiJIUzI1Ni...' },
            },
          },
        },
      },
    },
  },
};
