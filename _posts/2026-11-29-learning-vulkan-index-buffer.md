---
title: "Episode 16: Index Buffers — Reusing Vertices"
image:
  path: /assets/img/vulkan-index-buffer-result.png
date: 2026-11-29 13:00:00 +0900
categories: [Vulkan]
tags: [vulkan, index-buffer, vertex-buffer, c++]
description: "Building a rectangle from two triangles and using an index buffer to reuse their shared vertices."
---

Today I followed the Vulkan Tutorial's [Index buffer chapter](https://docs.vulkan.org/tutorial/latest/04_Vertex_buffers/03_Index_buffer.html) and implemented [19_index_buffer](https://github.com/will-hcau/The_Journey_of_Learning_Vulkan/tree/main/src/basic/19_index_buffer).

A complex object is usually built from many triangles. When two triangles sit beside each other, they often share a corner. If we store a complete copy of every triangle's vertices, the shared corners appear more than once. An **index buffer** lets us store each vertex once and refer to it by number wherever a triangle needs it.

## Two triangles, four corners

A rectangle is a simple example. We can split it into two triangles along a diagonal. The triangles share the two vertices at the ends of that diagonal:

![Two triangles form a rectangle and share the diagonal vertices A and C]({{ '/assets/img/vulkan-shared-rectangle-vertices.svg' | relative_url }})

The first triangle uses corners A, B, and C. The second uses C, D, and A. There are six triangle-corner references altogether, but only four unique corner vertices. If each vertex contains position, color, and other attributes, storing a duplicate record for A and C is unnecessary.

## Use indices to refer to shared vertices

We give the four rectangle corners numbers from 0 to 3. The index list says which vertex to use for each triangle:

![Index sequence 0, 1, 2, 2, 3, 0 forms two triangles from four stored vertices]({{ '/assets/img/vulkan-rectangle-index-order.svg' | relative_url }})

The first three values, `0, 1, 2`, form the first triangle. The next three, `2, 3, 0`, form the second. Indices `2` and `0` appear again, so the GPU reuses those vertices from the vertex buffer instead of needing duplicate vertex records.

This is the point of indexing: **the vertex buffer stores vertex data; the index buffer describes the order in which to reuse that data to assemble triangles.**

## Create the vertex and index data

Our implementation stores four `TriangleVertex` values and six 16-bit indices in `main.cpp`:

{% raw %}
~~~cpp
inline static const std::array<TriangleVertex, 4> vertices = {{
    {{-0.5F, -0.5F}, {1.0F, 0.0F, 0.0F}},
    {{ 0.5F, -0.5F}, {0.0F, 1.0F, 0.0F}},
    {{ 0.5F,  0.5F}, {0.0F, 0.0F, 1.0F}},
    {{-0.5F,  0.5F}, {1.0F, 1.0F, 1.0F}}}};

inline static const std::array<uint16_t, 6> indices =
    {{0, 1, 2, 2, 3, 0}};
~~~
{% endraw %}

Each `TriangleVertex` contains one rectangle corner's position and color. The six indices refer to those four records in the order needed to draw the two triangles. As with the vertex data in the previous chapter, we create a buffer for the indices and upload the data through a staging buffer into device-local memory.

During setup, we create both buffers from their arrays:

~~~cpp
_vertexBuffer = std::make_unique<VertexBuffer>(
    *_device, vertices.data(), sizeof(vertices));
_indexBuffer = std::make_unique<IndexBuffer>(
    *_device, indices.data(), indices.size());
~~~

The `IndexBuffer` wrapper records the index count as well as uploading the bytes. In our sample, its base `Buffer` receives the `eIndexBuffer` usage flag, while the common buffer code adds transfer-destination usage and copies from host-visible staging memory, just as it does for vertex data.

Here is the constructor from our implementation. It calculates the byte size from the number of 16-bit indices, then sends the data through the shared `Buffer` upload path:

~~~cpp
IndexBuffer::IndexBuffer(
    const Device& device, const uint16_t* data, std::size_t count)
    : Buffer(device, data, sizeof(uint16_t) * count,
             vk::BufferUsageFlagBits::eIndexBuffer),
      _indexCount(static_cast<uint32_t>(count))
{
}
~~~

## Bind the index buffer and draw

The command buffer still binds the vertex buffer. It now also binds the index buffer and calls `drawIndexed`:

~~~cpp
commandBuffer.bindVertexBuffers(
    0, *vertexBuffer.handle(), vk::DeviceSize{0});
commandBuffer.bindIndexBuffer(
    *indexBuffer.handle(), 0, vk::IndexType::eUint16);
commandBuffer.drawIndexed(
    indexBuffer.indexCount(), 1, 0, 0, 0);
~~~

`eUint16` tells Vulkan that each index is an unsigned 16-bit value. The first argument to `drawIndexed` is the number of indices to read, which is six for our two triangles. Vulkan consumes those indices in groups of three and looks up each referenced vertex in the bound vertex buffer.

The drawing flow is much like before: bind the pipeline and vertex buffer, then issue a draw command. The difference is that the index buffer supplies the vertex order, and `drawIndexed` uses it to build the triangles.

## The result

Our sample draws a colored rectangle made from two triangles. The vertex buffer contains four corner records; the index buffer contains six references, reusing two corners along the diagonal.

<div style="width: 65%; margin: 0 auto;">
  <img src="{{ '/assets/img/vulkan-index-buffer-result.png' | relative_url }}" alt="The Vulkan index buffer sample rendering a colored rectangle from two triangles" style="display: block; width: 100%;">
</div>

Indexing becomes especially useful as meshes grow. When triangles share vertices, we can keep one copy of each vertex's attributes and use indices to describe how those vertices form the surface.
