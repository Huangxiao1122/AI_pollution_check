export async function placeholderRoutes(fastify) {
  const placeholders = [
    'scene-text'
  ];

  for (const moduleName of placeholders) {
    fastify.post(`/api/v1/tasks/${moduleName}-detect`, async function (_, reply) {
      return reply.code(501).send({
        module: moduleName,
        status: 'not_implemented',
        message: `${moduleName} detection is reserved but not implemented in this version.`
      });
    });
  }
}
