---
title: "Episode 20: Staging Buffers — Getting Vertex Data to the GPU"
description: "Why a staging buffer helps place vertex data in GPU-local memory, and how a one-time command buffer copies it there."
pubDate: "2026-11-28 13:00:00 +0900"
category: "Vulkan"
tags: ["vulkan", "staging-buffer", "vertex-buffer", "memory", "c++"]
---

Today I followed the Vulkan Tutorial's [Staging buffer chapter](https://docs.vulkan.org/tutorial/latest/04_Vertex_buffers/02_Staging_buffer.html) and implemented [18_staging_buffer](https://github.com/will-hcau/The_Journey_of_Learning_Vulkan/tree/main/src/basic/18_staging_buffer).

So far, our program has written vertex data directly into the vertex buffer. That works for our triangle, but it can become a problem as the application grows:

- The CPU needs memory it can write to.
- That memory may not be the fastest memory for the GPU to read from while drawing.
- In a real application with larger meshes, this can make direct CPU writes a poor choice for frequently used vertex data.

We want the GPU to read vertex data from fast, device-local memory. A **staging buffer** gives us a temporary, CPU-accessible place to write the data before copying it into the final vertex buffer.

The explanations below follow my implementation and use its `createBuffer()`, `createVertexBuffer()`, and `copyBuffer()` functions.

## How we have uploaded vertices so far

Our triangle's vertices are stored in a C++ array. In the previous sample, the `VertexBuffer` constructor created a CPU-accessible buffer and copied the array directly into its mapped memory. The upload itself looked like this:

~~~cpp
void* mapped = _memory.mapMemory(0, size);
std::memcpy(mapped, data, static_cast<std::size_t>(size));
_memory.unmapMemory();
~~~

This is convenient and works well for our small triangle. But the memory the CPU can write is not always the fastest memory for the GPU to read while drawing.

## Why add a staging buffer?

In a larger application, a mesh may contain a lot of vertex data. CPU-accessible memory is not always the best place for the GPU to read that data while drawing. On a dedicated graphics card, **device-local memory** is generally the preferred location for data the GPU uses frequently.

The CPU still needs a way to provide the initial bytes. So we use two buffers with different jobs:

1. A **staging buffer** in host-visible memory. The CPU can map it and write the vertices.
2. A **vertex buffer** in device-local memory. The GPU reads it when rendering.

We copy the bytes from the first buffer to the second once the data is ready. The staging buffer is temporary; after the copy has finished, it can be released.

## Create and fill the two buffers

Our `VertexBuffer` constructor first creates the destination buffer. It can receive a copy and later serve as vertex input:

~~~cpp
_buffer = createBuffer(size,
    vk::BufferUsageFlagBits::eTransferDst |
    vk::BufferUsageFlagBits::eVertexBuffer);
_memory = allocateMemory(_buffer,
    vk::MemoryPropertyFlagBits::eDeviceLocal);
_buffer.bindMemory(*_memory, 0);
~~~

`eTransferDst` allows the buffer to receive data through a copy command. `eVertexBuffer` allows us to bind it as vertex input when drawing. We request `eDeviceLocal` memory because the GPU will read this buffer during rendering; this memory is not mapped by the CPU in our sample.

Next, we create the source buffer and write the vertex data into it:

~~~cpp
auto stagingBuffer = createBuffer(
    size, vk::BufferUsageFlagBits::eTransferSrc);
auto stagingMemory = allocateMemory(stagingBuffer,
    vk::MemoryPropertyFlagBits::eHostVisible |
    vk::MemoryPropertyFlagBits::eHostCoherent);
stagingBuffer.bindMemory(*stagingMemory, 0);

void* mapped = stagingMemory.mapMemory(0, size);
std::memcpy(mapped, data, static_cast<std::size_t>(size));
stagingMemory.unmapMemory();
~~~

`eTransferSrc` lets the staging buffer supply bytes to a buffer-copy command. The memory flags answer which properties we need from the allocated memory:

- **`eHostVisible`** means the CPU can map the staging memory and write into it.
- **`eHostCoherent`** means those CPU writes are automatically made available to the device; we do not need to explicitly flush the mapped range.

The vertical bar (`|`) combines memory property flags: here, the staging allocation asks for memory that is both host visible and host coherent. Usage flags and memory flags do different jobs: usage flags declare which buffer operations are allowed, while memory flags select properties for its backing allocation. After filling the source buffer, the constructor calls `copyBuffer()` to transfer the bytes into the destination.

At this point, the CPU has written the data, but the final vertex buffer still needs to receive it.

## Record a buffer copy command

Vulkan does not copy the bytes just because we created the two buffers. Our `copyBuffer()` creates a transient command pool and allocates a primary command buffer from it. It records the copy as a one-time operation:

~~~cpp
commandBuffer.begin({
    .flags = vk::CommandBufferUsageFlagBits::eOneTimeSubmit});
commandBuffer.copyBuffer(
    *source, *destination, vk::BufferCopy{.size = size});
commandBuffer.end();
~~~

Here, **`eOneTimeSubmit`** tells Vulkan that we expect to submit this command buffer once. In `copyBuffer()`, the pool is also created with **`eTransient`**, a hint that its command buffers are short-lived. The allocation uses **`ePrimary`**, meaning this command buffer can be submitted directly to the queue.

Then it submits that command buffer to the graphics queue and waits for the queue to become idle:

~~~cpp
_device.graphicsQueue().submit(submitInfo, nullptr);
_device.graphicsQueue().waitIdle();
~~~

The `VertexBuffer` constructor calls `copyBuffer()` during setup, so this upload does not happen every frame. Waiting for the copy to finish also ensures the temporary staging buffer can be destroyed safely when the constructor returns. The device-local vertex buffer remains available for drawing.

## What changed

We started with vertex data in a C++ array and wrote it directly into a CPU-accessible vertex buffer. Now we write it into a host-visible staging buffer, then use a one-time command buffer to copy it into a device-local vertex buffer.

That adds a setup step, but it gives the GPU a buffer in memory suited to its reads. For our triangle, the performance difference is not something we expect to notice. The sample is teaching the upload pattern we can use as our geometry grows.

The staging buffer is just the temporary path from CPU data to GPU-local storage: **write, copy, draw**.
